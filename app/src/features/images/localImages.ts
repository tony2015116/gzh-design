/**
 * 本机 images/ 文件夹里的图片（桌面版）。
 *
 * 从链接导入的文章，图片存进 images/，正文里写 `images/xxx.jpg`（做法同火星编辑器）。
 * 萝卜的文章存在应用数据库里，不是硬盘上的 .md，所以这种相对地址浏览器自己解析不了：
 * - 预览：读出文件，换成 blob: 地址再交给渲染器（见 useLocalImages）；正文本身不变。
 * - 复制到公众号：blob: 粘贴出去没用，复制前换成内嵌图片（inlineLocalImages）。
 * - 推草稿、导长图：预览里已经是 blob: 地址，照常读取。
 * - 推草稿的封面、文章图片列表：按地址直接读（loadLocalImage）。
 *
 * 网页版没有这个文件夹，images/ 地址保持原样（显示不出来）。
 */
import { useEffect, useMemo, useState } from 'react';
import { blobToDataUrl, prepareImage } from '../../services/imagePrepare';

type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };

export interface ImagesInfo {
  /** 文件夹在硬盘上的位置 */
  dir: string;
  /** 用户自己选的位置（不是默认的应用数据目录） */
  custom: boolean;
  /** 在工作区里（跟着工作区走，不能单独改位置） */
  workspace?: boolean;
}

export interface LocalImagesBridge {
  info(): Promise<Result<ImagesInfo>>;
  /** 文件夹里已有的图片文件名 */
  list(): Promise<Result<string[]>>;
  /** 写一张图，返回实际用的文件名（重名时自动加序号） */
  write(name: string, bytes: Uint8Array): Promise<Result<string>>;
  read(name: string): Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  /** 让用户选一个文件夹；取消时返回 null */
  chooseDir(): Promise<Result<ImagesInfo | null>>;
  resetDir(): Promise<Result<ImagesInfo>>;
  openDir(): Promise<Result<void>>;
}

export function getLocalImagesBridge(): LocalImagesBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.images ?? null : null;
}

async function unwrapResult<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export const LOCAL_IMAGE_DIR = 'images/';

/** images/xxx.jpg（或 ./images/xxx.jpg） → xxx.jpg；不是就返回 null */
export function localImageName(src: string | null | undefined): string | null {
  const match = /^(?:\.\/)?images\/([^/\\?#]+)$/.exec((src ?? '').trim());
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export const isLocalImage = (src: string | null | undefined) => localImageName(src) !== null;
export const localImagePath = (name: string) => `${LOCAL_IMAGE_DIR}${name}`;

/** 正文里出现的本机图片地址：Markdown 图片、HTML src、组件属性（avatar="images/…"）都算 */
const LOCAL_REF = /(?<=[("'=<])(?:\.\/)?images\/[^\s)"'<>]+/g;

export function localImagesIn(markdown: string): string[] {
  return [...new Set(markdown.match(LOCAL_REF) ?? [])].filter(isLocalImage);
}

/* ---------------- 读文件 ---------------- */

/** 地址 → blob: 地址；null 表示读过但读不到（文件不在了），不再重试 */
const urls = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function sniff(bytes: Uint8Array, fallback: string): string {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  return fallback;
}

/** 读出本机图片的原始内容 */
export async function readLocalImage(src: string, bridge = getLocalImagesBridge()): Promise<Blob> {
  const name = localImageName(src);
  if (!name) throw new Error(`不是 images 文件夹里的图片：${src}`);
  if (!bridge) throw new Error('本机图片只能在桌面版里读取。');
  const { bytes, mime } = await unwrapResult(bridge.read(name));
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes as ArrayLike<number>);
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const byExt = ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' } as Record<string, string>)[ext] ?? '';
  return new Blob([data as BlobPart], { type: sniff(data, mime || byExt) });
}

/** 本机图片的 blob: 地址（预览、缩略图用），同一张只读一次 */
export function loadLocalImage(src: string): Promise<string | null> {
  const key = localImagePath(localImageName(src) ?? src);
  if (urls.has(key)) return Promise.resolve(urls.get(key)!);
  let pending = inflight.get(key);
  if (!pending) {
    pending = readLocalImage(key)
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => null)
      .then((url) => {
        urls.set(key, url);
        inflight.delete(key);
        return url;
      });
    inflight.set(key, pending);
  }
  return pending;
}

/** 已经读好的 blob: 地址（同步，没读好返回 undefined） */
export function cachedLocalImage(src: string): string | null | undefined {
  const name = localImageName(src);
  return name ? urls.get(localImagePath(name)) : undefined;
}

/** 预览里的图片地址（images/xxx，或者读好以后换成的 blob:）→ 本机文件名；不是本机图片返回 null */
export function localNameOfSrc(src: string): string | null {
  const direct = localImageName(src);
  if (direct) return direct;
  if (!/^blob:/i.test(src)) return null;
  for (const [path, url] of urls) if (url === src) return localImageName(path);
  return null;
}

/** 把正文里已经读好的本机图片换成 blob: 地址；行数和位置都不变，预览的行号对得上 */
export function resolveLocalImages(markdown: string): string {
  if (!markdown.includes('images/')) return markdown;
  return markdown.replace(LOCAL_REF, (ref) => cachedLocalImage(ref) || ref);
}

/** 预览用：正文里的本机图片读好以后换成 blob: 地址，读完一张就刷新一次 */
export function useLocalImages(markdown: string): string {
  const [version, setVersion] = useState(0);
  const refs = useMemo(() => (getLocalImagesBridge() ? localImagesIn(markdown) : []), [markdown]);
  useEffect(() => {
    const missing = refs.filter((ref) => cachedLocalImage(ref) === undefined);
    if (!missing.length) return;
    let alive = true;
    void Promise.all(missing.map(loadLocalImage)).then(() => { if (alive) setVersion((v) => v + 1); });
    return () => { alive = false; };
  }, [refs]);
  // version 变了说明有新读好的图
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => resolveLocalImages(markdown), [markdown, version]);
}

/** 单张缩略图用 */
export function useLocalImageUrl(src: string): string {
  const [, setVersion] = useState(0);
  const local = isLocalImage(src);
  useEffect(() => {
    if (!local || cachedLocalImage(src) !== undefined || !getLocalImagesBridge()) return;
    let alive = true;
    void loadLocalImage(src).then(() => { if (alive) setVersion((v) => v + 1); });
    return () => { alive = false; };
  }, [src, local]);
  return local ? cachedLocalImage(src) || src : src;
}

/* ---------------- 复制到公众号 ---------------- */

/** blob: 地址是这台电脑上这个窗口里的，粘贴出去对方读不到；复制前换成内嵌图片（必要时压缩） */
export async function inlineLocalImages(root: HTMLElement): Promise<{ inlined: number; failed: number }> {
  const images = [...root.querySelectorAll<HTMLImageElement>('img')].filter((image) => /^blob:/i.test(image.getAttribute('src') || ''));
  const done = new Map<string, string | null>();
  let inlined = 0;
  let failed = 0;
  for (const image of images) {
    const src = image.getAttribute('src')!;
    if (!done.has(src)) {
      try {
        const blob = await (await fetch(src)).blob();
        done.set(src, await blobToDataUrl(blob.type === 'image/gif' ? blob : await prepareImage(blob)));
      } catch {
        done.set(src, null);
      }
    }
    const dataUrl = done.get(src);
    if (dataUrl) { image.setAttribute('src', dataUrl); inlined++; } else failed++;
  }
  return { inlined, failed };
}

/* ---------------- 存图 ---------------- */

/** 把一张图存进 images/，返回正文里要写的地址 images/<实际文件名> */
export async function saveLocalImage(name: string, blob: Blob, bridge = getLocalImagesBridge()): Promise<string> {
  if (!bridge) throw new Error('只有桌面版能把图片存到本机。');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const finalName = await unwrapResult(bridge.write(name, bytes));
  const path = localImagePath(finalName);
  // 顺手放进缓存，导入完预览马上能显示
  urls.set(path, URL.createObjectURL(blob));
  return path;
}

export async function listLocalImages(bridge = getLocalImagesBridge()): Promise<string[]> {
  if (!bridge) return [];
  return unwrapResult(bridge.list());
}

export const imagesFolder = {
  info: () => unwrapResult(getLocalImagesBridge()!.info()),
  choose: async () => { const info = await unwrapResult(getLocalImagesBridge()!.chooseDir()); if (info) clearLocalImageCache(); return info; },
  reset: async () => { const info = await unwrapResult(getLocalImagesBridge()!.resetDir()); clearLocalImageCache(); return info; },
  open: () => unwrapResult(getLocalImagesBridge()!.openDir()),
};

/** 换了文件夹以后，之前读到的图作废 */
export function clearLocalImageCache() {
  urls.forEach((url) => { if (url) URL.revokeObjectURL(url); });
  urls.clear();
}
