/**
 * 「萝卜代画」：agent（比如用 MiniMax、DeepSeek 跑的 Claude Code）自己画不了图，
 * 就在 article.md 里放一个占位块，说清楚要画什么：
 *
 *   ```luobo-image
 *   说明：雨天屋檐下的黑猫
 *   尺寸：横图
 *   雨天里，一只黑猫蹲在老街屋檐下，看着水洼里的涟漪，水彩风格……
 *   ```
 *
 * 这一轮结束后，萝卜用作者在「设置 → AI 排版」里填的生图模型画出来、传到 PicGo 图床，
 * 把占位块换成 `![说明](图床地址)`。画失败的占位块原样留着，作者配好之后可以再让它画。
 */
import { generateImage, loadImageModel, storeGeneratedImage, type GenerateImageOptions } from '../../services/aiImage';

export interface ImageRequest {
  /** 整个占位块在正文里的位置 */
  start: number;
  end: number;
  alt: string;
  prompt: string;
  size: NonNullable<GenerateImageOptions['size']>;
}

const BLOCK = /^([ \t]*)(`{3,}|~{3,})[ \t]*luobo-image[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\2[ \t]*$/gm;
const FIELD = /^\s*(说明|alt|尺寸|size)\s*[:：]\s*(.*)$/i;

function sizeOf(value: string): ImageRequest['size'] {
  if (/竖|portrait|1024x1536|9\s*[:：x]\s*16|3\s*[:：x]\s*4/i.test(value)) return '1024x1536';
  if (/方|square|1024x1024|1\s*[:：x]\s*1/i.test(value)) return '1024x1024';
  return '1536x1024';
}

/** 找出正文里所有「萝卜代画」占位块 */
export function findImageRequests(markdown: string): ImageRequest[] {
  const found: ImageRequest[] = [];
  for (const match of markdown.matchAll(BLOCK)) {
    let alt = '';
    let size: ImageRequest['size'] = '1536x1024';
    const lines: string[] = [];
    for (const line of match[3].split(/\r?\n/)) {
      const field = FIELD.exec(line);
      if (field && /说明|alt/i.test(field[1])) alt = field[2].trim();
      else if (field) size = sizeOf(field[2]);
      else lines.push(line);
    }
    const prompt = lines.join('\n').trim() || alt;
    if (!prompt) continue;
    const start = match.index! + match[1].length;
    found.push({ start, end: match.index! + match[0].length, alt: (alt || prompt).replace(/\s+/g, ' ').slice(0, 60), prompt, size });
  }
  return found;
}

/** 图片说明里不能有方括号，否则 Markdown 图片语法会断 */
const safeAlt = (alt: string) => alt.replace(/[[\]\\]/g, ' ').trim();

export interface ImageGenConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** 作者在设置里填的 Key、接口地址和生图模型 */
export function loadImageGenConfig(): ImageGenConfig {
  const read = (key: string) => { try { return (localStorage.getItem(key) || '').trim(); } catch { return ''; } };
  return { apiKey: read('openai_api_key'), baseUrl: read('openai_api_base') || 'https://api.openai.com/v1', model: loadImageModel() };
}

export interface ImageGenResult {
  markdown: string;
  found: number;
  made: number;
  failed: number;
  firstError?: string;
}

export interface ImageGenDeps {
  config?: ImageGenConfig;
  generate?: (options: GenerateImageOptions) => Promise<Blob>;
  store?: (blob: Blob) => Promise<string>;
  onProgress?: (done: number, total: number) => void;
}

/** 画出正文里所有占位块并换成图床地址；没有占位块就原样返回 */
export async function fulfillImageRequests(markdown: string, deps: ImageGenDeps = {}): Promise<ImageGenResult> {
  const requests = findImageRequests(markdown);
  if (!requests.length) return { markdown, found: 0, made: 0, failed: 0 };
  const config = deps.config ?? loadImageGenConfig();
  if (!config.model || !config.apiKey) {
    return {
      markdown,
      found: requests.length,
      made: 0,
      failed: requests.length,
      firstError: !config.apiKey
        ? '还没填 API Key：在「设置 → AI 排版」填好 Key、接口地址和「生图模型」后，跟 Agent 说「把图画出来」即可。'
        : '还没设置生图模型：在「设置 → AI 排版」的「生图模型」里填一个（比如 gpt-image-2），再跟 Agent 说「把图画出来」即可。',
    };
  }
  const generate = deps.generate ?? generateImage;
  const store = deps.store ?? storeGeneratedImage;
  const urls = new Map<ImageRequest, string>();
  let failed = 0;
  let firstError: string | undefined;
  for (let index = 0; index < requests.length; index += 1) {
    deps.onProgress?.(index, requests.length);
    const request = requests[index];
    try {
      const blob = await generate({ ...config, prompt: request.prompt, size: request.size });
      urls.set(request, await store(blob));
    } catch (error) {
      failed += 1;
      firstError ??= error instanceof Error ? error.message : String(error);
    }
  }
  deps.onProgress?.(requests.length, requests.length);
  let next = markdown;
  for (const request of [...requests].reverse()) {
    const url = urls.get(request);
    if (url) next = `${next.slice(0, request.start)}![${safeAlt(request.alt)}](${url})${next.slice(request.end)}`;
  }
  return { markdown: next, found: requests.length, made: urls.size, failed, firstError };
}
