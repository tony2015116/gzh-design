// 把正文里嵌成 Base64 的图片（旧文章或导入的 Markdown 里会有）批量传到 PicGo 图床，换成公开链接。上传函数由调用方注入，便于测试。
import { findArticleImages, replaceArticleImage } from './imageReferences';

export const isEmbeddedImage = (src: string) => /^data:image\//i.test(src.trim());

export interface UploadEmbeddedResult {
  markdown: string;
  uploaded: number;
  failed: string[];
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data = ''] = dataUrl.split(',', 2);
  const type = header.match(/^data:([^;,]+)/i)?.[1] || 'image/png';
  const binary = header.includes(';base64') ? atob(data) : decodeURIComponent(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type });
}

export async function uploadEmbeddedImages(
  markdown: string,
  upload: (blob: Blob) => Promise<string>,
  onProgress?: (done: number, total: number) => void,
): Promise<UploadEmbeddedResult> {
  const total = findArticleImages(markdown).filter((image) => isEmbeddedImage(image.src)).length;
  const cache = new Map<string, string>();
  const failed: string[] = [];
  let current = markdown;
  let uploaded = 0;
  let done = 0;
  // 从后往前替换，前面图片的位置不受影响；每轮重新定位，确保位置准确
  let skip = 0;
  for (;;) {
    const embedded = findArticleImages(current).filter((image) => isEmbeddedImage(image.src));
    const target = embedded[embedded.length - 1 - skip];
    if (!target) break;
    try {
      let url = cache.get(target.src);
      if (!url) {
        url = await upload(dataUrlToBlob(target.src));
        cache.set(target.src, url);
      }
      current = replaceArticleImage(current, target, url);
      uploaded += 1;
    } catch (error) {
      failed.push(`「${target.alt || '未命名图片'}」：${error instanceof Error ? error.message : String(error)}`);
      skip += 1;
    }
    done += 1;
    onProgress?.(done, total);
  }
  return { markdown: current, uploaded, failed };
}

/**
 * 本机 images/ 文件夹里的图片（从链接导入时存的）批量传到 PicGo 图床，换成公开链接。
 * 读文件和上传都由调用方注入，便于测试。文件本身留在 images/ 里，不删。
 */
export async function uploadLocalImages(
  markdown: string,
  isLocal: (src: string) => boolean,
  read: (src: string) => Promise<Blob>,
  upload: (blob: Blob) => Promise<string>,
  onProgress?: (done: number, total: number) => void,
): Promise<UploadEmbeddedResult> {
  const sources = [...new Set(findArticleImages(markdown).map((image) => image.src).filter(isLocal))];
  const mapped = new Map<string, string>();
  const failed: string[] = [];
  for (let index = 0; index < sources.length; index++) {
    onProgress?.(index, sources.length);
    try {
      mapped.set(sources[index], await upload(await read(sources[index])));
    } catch (error) {
      failed.push(`「${sources[index]}」：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  onProgress?.(sources.length, sources.length);
  let current = markdown;
  for (const image of findArticleImages(current).filter((item) => mapped.has(item.src)).reverse()) {
    current = replaceArticleImage(current, image, mapped.get(image.src)!);
  }
  return { markdown: current, uploaded: mapped.size, failed };
}
