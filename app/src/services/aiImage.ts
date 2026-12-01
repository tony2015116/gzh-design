// AI 生图：调用 OpenAI 兼容的 /images/generations 接口，为场景图、封面图生成插画。
// 生成的图片和粘贴的截图走同一套处理：压缩；配置了图床就上传换成公开链接，否则嵌成 Base64。
import type { IllustrationPlanItem } from './illustrationService';
import { compressImageToBlob, hasRemoteUpload, uploadImageBlob } from './imageUpload';

export const IMAGE_MODEL_KEY = 'openai_image_model';

/** 留空表示不开启 AI 生图，场景图和封面图退回本机信息图 */
export function loadImageModel(): string {
  try {
    return (localStorage.getItem(IMAGE_MODEL_KEY) || '').trim();
  } catch {
    return '';
  }
}

const STYLE_HINT: Record<string, string> = {
  editorial: '杂志社论插画风格，构图克制，色块简洁',
  warm: '温暖的扁平插画风格，柔和光线',
  minimal: '极简扁平插画风格，大面积留白',
  blueprint: '简洁的扁平插画风格，线条清爽',
};

/** 纯函数：根据配图建议拼出生图提示词 */
export function buildImagePrompt(item: Pick<IllustrationPlanItem, 'alt' | 'purpose' | 'type' | 'style' | 'anchor'>, accentColor?: string): string {
  const excerpt = (item.anchor.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const style = STYLE_HINT[item.style] || STYLE_HINT.editorial;
  return [
    `为一篇微信公众号文章画一张${item.type === 'cover' ? '横幅头图' : '正文插图'}。`,
    `画面内容：${item.alt}。${item.purpose}`,
    excerpt ? `相关段落：${excerpt}` : '',
    excerpt ? '请根据相关段落，画出其中最具体的场景、动作或意象，而不是抽象概念。' : '',
    `风格：${style}${accentColor ? `，主色与 ${accentColor} 协调` : ''}，画面干净，适合在手机上阅读时观看。`,
    '要求：画面中不要出现任何文字、字母、数字、水印或标志；不要出现真实人物的肖像。',
  ].filter(Boolean).join('\n');
}

export type ParsedImageResponse = { kind: 'base64'; data: string } | { kind: 'url'; url: string };

/** 纯函数：GPT 图像模型返回 b64_json；部分兼容服务只返回临时链接 */
export function parseImageResponse(body: unknown): ParsedImageResponse {
  const first = (body as { data?: Array<{ b64_json?: unknown; url?: unknown }> })?.data?.[0];
  if (typeof first?.b64_json === 'string' && first.b64_json) return { kind: 'base64', data: first.b64_json };
  if (typeof first?.url === 'string' && first.url) return { kind: 'url', url: first.url };
  throw new Error('生图接口没有返回图片。');
}

function base64ToBlob(data: string, type = 'image/png'): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

const blobToDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('无法读取生成的图片'));
  reader.readAsDataURL(blob);
});

export interface GenerateImageOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  prompt: string;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
}

export async function generateImage({ apiKey, baseUrl, model, prompt, size = '1536x1024' }: GenerateImageOptions): Promise<Blob> {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/images/generations`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    // GPT 图像模型固定返回 base64，且不支持 response_format 参数，所以不传
    body: JSON.stringify({ model, prompt, n: 1, size }),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`生图接口返回的不是 JSON（HTTP ${response.status}），请检查接口地址。`);
  }
  if (!response.ok) {
    const message = (body as { error?: { message?: string } })?.error?.message;
    throw new Error(`生图失败（HTTP ${response.status}）${message ? `：${message}` : ''}`);
  }
  const parsed = parseImageResponse(body);
  if (parsed.kind === 'base64') return base64ToBlob(parsed.data);
  const download = await fetch(parsed.url);
  if (!download.ok) throw new Error(`下载生成的图片失败（HTTP ${download.status}）`);
  return await download.blob();
}

/** 压缩后上传图床；没有配置图床或上传失败时返回 Base64，并带回失败原因 */
export async function storeGeneratedImage(blob: Blob): Promise<{ src: string; uploaded: boolean; uploadError?: string }> {
  const compressed = await compressImageToBlob(new File([blob], 'ai-illustration.png', { type: blob.type || 'image/png' }), 1280, 0.85);
  let uploadError: string | undefined;
  if (hasRemoteUpload()) {
    try {
      return { src: await uploadImageBlob(compressed), uploaded: true };
    } catch (error) {
      uploadError = error instanceof Error ? error.message : String(error);
    }
  }
  return { src: await blobToDataUrl(compressed), uploaded: false, uploadError };
}
