/**
 * 文章配图的统一存放入口：先传 PicGo；PicGo 没打开、上传失败时（桌面版）先存进本机 images/ 文件夹，
 * 正文里写 `images/xxx.png`，预览照常显示。这些「待同步」的图记在本机，PicGo 能用了以后
 * （usePicgoSync）自动传上去，把正文里的地址换成图床链接。
 *
 * 只管文章配图（粘贴、拖入、AI 配图、信息图、Agent 放的图）。图库、「文章图片」里的一键上传
 * 仍然只走 PicGo——它们本来就是要传到图床，存回本机没有意义。
 */
import { uploadImageBlob } from './imageUpload';
import { getLocalImagesBridge, isLocalImage, localImageName, saveLocalImage, type LocalImagesBridge } from '../features/images/localImages';

const PENDING_KEY = 'luobo_picgo_pending';
export const LOCAL_FALLBACK_EVENT = 'luobo:image-saved-locally';

/* ---------------- 待同步清单 ---------------- */

export function loadPendingImages(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && isLocalImage(item)) : [];
  } catch {
    return [];
  }
}

function savePending(list: string[]) {
  try {
    if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify([...new Set(list)]));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* 存不下就算了：图片还在 images/ 里，可以在「文章图片」里手动上传 */ }
}

export function addPendingImage(path: string) {
  savePending([...loadPendingImages(), path]);
}

export function removePendingImages(paths: Iterable<string>) {
  const done = new Set([...paths].map((path) => localImageName(path)));
  savePending(loadPendingImages().filter((item) => !done.has(localImageName(item))));
}

/** 正文里还等着传到 PicGo 的本机图片 */
export function pendingImagesIn(markdown: string): string[] {
  if (!markdown.includes('images/')) return [];
  const pending = new Set(loadPendingImages().map((item) => localImageName(item)));
  return [...new Set((markdown.match(/(?:\.\/)?images\/[^\s)"'<>]+/g) ?? []).filter((ref) => pending.has(localImageName(ref))))];
}

/* ---------------- 存图 ---------------- */

function fallbackName(blob: Blob): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : blob.type === 'image/gif' ? 'gif' : 'jpg';
  return `luobo-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
}

export interface StoreDeps {
  upload?: (blob: Blob) => Promise<string>;
  bridge?: LocalImagesBridge | null;
  save?: (name: string, blob: Blob) => Promise<string>;
}

/**
 * 存一张文章配图，返回正文里要写的地址：图床链接，或者 PicGo 不可用时的 images/xxx。
 * 网页版没有本机文件夹，PicGo 失败时照旧报错。
 */
export async function storeArticleImage(blob: Blob, deps: StoreDeps = {}): Promise<string> {
  const upload = deps.upload ?? uploadImageBlob;
  try {
    return await upload(blob);
  } catch (error) {
    const bridge = deps.bridge === undefined ? getLocalImagesBridge() : deps.bridge;
    if (!bridge) throw error;
    const save = deps.save ?? ((name: string, data: Blob) => saveLocalImage(name, data, bridge));
    const path = await save(fallbackName(blob), blob);
    addPendingImage(path);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(LOCAL_FALLBACK_EVENT, { detail: { reason: error instanceof Error ? error.message : String(error) } }));
    }
    return path;
  }
}
