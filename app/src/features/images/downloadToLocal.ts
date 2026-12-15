/**
 * 「把图床图片下载到本机」：正文里的网络图片存进本机 images/，正文换成本机路径。
 *
 * - 图床上的图不删；
 * - 顺手记下「本机图 → 原来的链接」（hostedLinks.ts），以后复制直接用原链接，不重复上传；
 * - 存的时候按「本机原图」规则处理（照片太大自动压缩，截图、PNG、动图不动）。
 */
import { contentHash, rememberHostedLink } from '../../services/hostedLinks';

const EXT_BY_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp' };
const KNOWN_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** 用链接里的文件名起本机文件名（去掉不能用的字符）；拿不到就叫「图片-序号」 */
export function localNameForUrl(url: string, mime: string, index: number): string {
  let base = '';
  try { base = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''); } catch { base = ''; }
  base = [...base].map((char) => (char.charCodeAt(0) < 0x20 ? '-' : char)).join('');
  base = base.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^\.+/, '').slice(-80);
  const ext = EXT_BY_MIME[mime] ?? 'jpg';
  if (!base || !/[^.-]/.test(base)) base = `图片-${index + 1}`;
  // 内容格式变了（比如 webp 压成了 jpg），扩展名跟着内容走
  const stem = KNOWN_EXT.test(base) ? base.replace(KNOWN_EXT, '') : base;
  return `${stem || `图片-${index + 1}`}.${ext}`;
}

export interface DownloadDeps {
  fetch: (url: string) => Promise<Blob>;
  /** 按「本机原图」规则处理 */
  prepare: (blob: Blob) => Promise<Blob>;
  /** 存进 images/，返回正文里要写的地址 images/<实际文件名> */
  save: (name: string, blob: Blob) => Promise<string>;
  remember?: (name: string, hash: string, url: string) => void;
}

export interface DownloadResult {
  /** 网络地址 → 本机路径 */
  replacements: Record<string, string>;
  failed: Array<{ url: string; reason: string }>;
}

export async function downloadImagesToLocal(urls: string[], deps: DownloadDeps, onProgress?: (done: number, total: number) => void): Promise<DownloadResult> {
  const list = [...new Set(urls)];
  const result: DownloadResult = { replacements: {}, failed: [] };
  for (let index = 0; index < list.length; index++) {
    const url = list[index];
    onProgress?.(index, list.length);
    try {
      const blob = await deps.fetch(url);
      if (!blob.type.startsWith('image/')) throw new Error('下载下来的不是图片');
      const ready = blob.type === 'image/gif' ? blob : await deps.prepare(blob).catch(() => blob);
      const path = await deps.save(localNameForUrl(url, ready.type || blob.type, index), ready);
      const name = path.replace(/^(?:\.\/)?images\//, '');
      (deps.remember ?? rememberHostedLink)(name, await contentHash(ready), url);
      result.replacements[url] = path;
    } catch (error) {
      result.failed.push({ url, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  onProgress?.(list.length, list.length);
  return result;
}
