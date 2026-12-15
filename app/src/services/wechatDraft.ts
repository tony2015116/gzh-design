import { buildWechatCopyRoot } from '../core/wechatExport';
import { isLocalImage, readLocalImage } from '../features/images/localImages';
import { MAX_CONTENT_BYTES, describeContentSize, prepareDraftContent } from './draftContent';

/** 桌面版暴露的接口（网页版里不存在） */
type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };
export interface WechatCredentialsInfo {
  configured: boolean;
  appId?: string;
  secretHint?: string;
  encrypted?: boolean;
}
export interface UploadFile {
  bytes: Uint8Array;
  mime: string;
  filename: string;
}
export interface WechatBridge {
  getCredentials(): Promise<Result<WechatCredentialsInfo>>;
  saveCredentials(value: { appId: string; secret?: string }): Promise<Result<WechatCredentialsInfo>>;
  clearCredentials(): Promise<Result<WechatCredentialsInfo>>;
  /** 这台电脑的出口 IP（填进公众号 IP 白名单） */
  egressIp(): Promise<Result<string>>;
  testConnection(): Promise<Result<boolean>>;
  fetchImage(url: string): Promise<Result<{ bytes: Uint8Array; mime: string }>>;
  uploadContentImage(file: UploadFile): Promise<Result<string>>;
  uploadCover(file: UploadFile): Promise<Result<{ mediaId: string; url: string }>>;
  /** 有 mediaId 就覆盖那篇草稿；它已不在时新建 */
  saveDraft(article: DraftArticle, mediaId?: string): Promise<Result<{ mediaId: string; updated: boolean }>>;
  /** 草稿箱一页（不带正文） */
  listDrafts(offset: number, count: number): Promise<Result<DraftPage>>;
  /** 一篇草稿的全部图文（带正文） */
  getDraft(mediaId: string): Promise<Result<DraftNewsItem[]>>;
  /** 覆盖前看一眼：还在不在、标题、公众号里最后修改时间（秒，找不到为 null） */
  draftInfo?(mediaId: string): Promise<Result<DraftInfo>>;
}
export interface DraftInfo {
  exists: boolean;
  title: string;
  updateTime: number | null;
}

/**
 * 公众号后台在萝卜上次推送之后又改过这篇草稿吗？
 * 萝卜自己覆盖时草稿的修改时间和推送时间差不了几秒，留 60 秒余量。
 */
export function editedInWechat(info: Pick<DraftInfo, 'updateTime'> | null, pushedAt?: number): boolean {
  if (!info?.updateTime || !pushedAt) return false;
  return info.updateTime * 1000 > pushedAt + 60_000;
}
export type { DraftItem, DraftNewsItem, DraftPage } from '../../desktop/wechat-core.mjs';
import type { DraftNewsItem, DraftPage } from '../../desktop/wechat-core.mjs';
export interface DraftArticle {
  title: string;
  author?: string;
  digest?: string;
  content: string;
  sourceUrl?: string;
  thumbMediaId: string;
  openComment?: boolean;
}

/** 从链接导入用：由桌面端取网页 HTML */
export interface DesktopWebBridge {
  fetchPage(url: string): Promise<Result<{ html: string; url: string }>>;
}

declare global {
  interface Window {
    gzhDesktop?: { wechat?: WechatBridge; web?: DesktopWebBridge; agent?: import('../features/agent/agentBridge').AgentBridge; images?: import('../features/images/localImages').LocalImagesBridge; workspace?: import('../features/workspace/workspaceModel').WorkspaceBridge; skills?: import('../skills/localSkill').LocalSkillBridge; snapshots?: import('../features/backup/snapshots').SnapshotBridge };
  }
}

export function getWechatBridge(): WechatBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.wechat ?? null : null;
}

export async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) {
    const error = new Error(result.error) as Error & { code?: number };
    // 公众号错误码（如 40007 封面素材失效）带出去，调用方按码处理
    if (typeof result.code === 'number') error.code = result.code;
    throw error;
  }
  return result.data;
}

// —— 封面素材复用 ——

/** 封面素材的身份：图床链接原样用；本机 data: 图片太长，取长度 + 哈希，不把整张图再存一遍 */
export function coverKey(src: string): string {
  if (!/^data:/i.test(src)) return src;
  let hash = 0x811c9dc5;
  for (let index = 0; index < src.length; index++) {
    hash ^= src.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `data:${src.length}:${(hash >>> 0).toString(16)}`;
}

/** 上次推送记下的封面素材（同一个公众号才能复用） */
export interface CoverMedia {
  mediaId: string;
  /** coverKey(封面地址) */
  key: string;
}

/** 素材已在后台删掉时公众号回的错误 */
export const isInvalidMedia = (error: unknown) =>
  (error as { code?: unknown })?.code === 40007 || /40007|invalid media_id/i.test(error instanceof Error ? error.message : String(error));

/**
 * 用封面素材保存草稿：封面没换就复用上次的素材 id，不再往素材库里传一张一样的；
 * 复用的素材在后台被删了（40007），重传一次再保存。
 */
export async function saveWithCover<T>(options: {
  key: string;
  known?: CoverMedia;
  upload: () => Promise<string>;
  save: (thumbMediaId: string) => Promise<T>;
}): Promise<{ result: T; mediaId: string; uploaded: boolean }> {
  const reusable = options.known?.key === options.key ? options.known.mediaId : '';
  if (reusable) {
    try {
      return { result: await options.save(reusable), mediaId: reusable, uploaded: false };
    } catch (error) {
      if (!isInvalidMedia(error)) throw error;
    }
  }
  const mediaId = await options.upload();
  return { result: await options.save(mediaId), mediaId, uploaded: true };
}

// —— 图片处理 ——

/** 正文图片：公众号只收 JPG / PNG，且小于 1MB */
export const CONTENT_IMAGE_LIMIT = 1024 * 1024;
/** 宽度超过这个就缩小（公众号正文显示宽度约 677px，留两倍清晰度） */
const MAX_IMAGE_WIDTH = 1440;

export function sniffMime(bytes: Uint8Array): string {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  const head = new TextDecoder().decode(b.slice(0, 256)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return '';
}

/** 公众号能直接收的格式和大小，不用再处理 */
export function isUploadReady(mime: string, size: number, limit = CONTENT_IMAGE_LIMIT): boolean {
  return (mime === 'image/png' || mime === 'image/jpeg') && size > 0 && size <= limit;
}

/** 自己解码 data: 地址（桌面版的安全策略不允许 fetch data:） */
export function decodeDataUrl(src: string): Uint8Array {
  const match = /^data:([^,]*?),(.*)$/is.exec(src);
  if (!match) throw new Error('图片数据格式不对');
  const [, header, payload] = match;
  if (/;base64$/i.test(header)) {
    const binary = atob(payload.replace(/\s/g, ''));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }
  return new TextEncoder().encode(decodeURIComponent(payload));
}

async function readSource(src: string, bridge: WechatBridge): Promise<Blob> {
  // 本机 images/ 文件夹里的图（推送封面时会直接用到这种地址）
  if (isLocalImage(src)) return readLocalImage(src);
  if (/^data:/i.test(src)) {
    const bytes = decodeDataUrl(src);
    const declared = /^data:([^;,]+)/i.exec(src)?.[1] ?? '';
    return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || declared });
  }
  if (/^https?:\/\//i.test(src)) {
    // 网络图片交给桌面端下载，不受跨域限制
    const { bytes, mime } = await unwrap(bridge.fetchImage(src));
    return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || mime });
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error(`读取图片失败：${src.slice(0, 80)}`);
  const blob = await response.blob();
  const bytes = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
  return new Blob([blob], { type: sniffMime(bytes) || blob.type });
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片无法解码')); };
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片转换失败'))), type, quality));
}

/** 转成公众号能收的 PNG / JPG，并压到上限以内 */
export async function toUploadable(blob: Blob, limit = CONTENT_IMAGE_LIMIT): Promise<{ blob: Blob; converted: boolean }> {
  if (isUploadReady(blob.type, blob.size, limit)) return { blob, converted: false };
  const image = await loadImage(blob);
  const isSvg = blob.type === 'image/svg+xml';
  const naturalWidth = image.naturalWidth || 1080;
  const naturalHeight = image.naturalHeight || Math.round(naturalWidth * 0.6);
  // 矢量图放大一倍更清晰
  let width = Math.min(MAX_IMAGE_WIDTH, isSvg ? naturalWidth * 2 : naturalWidth);
  const keepPng = blob.type === 'image/png' || isSvg;
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(width * (naturalHeight / naturalWidth)));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片');
    if (!keepPng || attempt > 0) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const out = keepPng && attempt === 0
      ? await canvasBlob(canvas, 'image/png')
      : await canvasBlob(canvas, 'image/jpeg', Math.max(0.6, 0.9 - attempt * 0.07));
    if (out.size <= limit) return { blob: out, converted: true };
    width *= 0.82;
  }
  throw new Error('图片太大，压缩后仍超过 1MB');
}

const extension = (mime: string) => (mime === 'image/png' ? 'png' : 'jpg');

async function asUploadFile(blob: Blob, name: string): Promise<UploadFile> {
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type, filename: `${name}.${extension(blob.type)}` };
}

// —— 推送流程 ——

export type PushStep = 'images' | 'cover' | 'draft';
export interface PushProgress {
  step: PushStep;
  done: number;
  total: number;
}
export interface PushOptions {
  element: HTMLElement;
  title: string;
  author?: string;
  digest?: string;
  sourceUrl?: string;
  openComment?: boolean;
  /** 封面图地址；不填就用正文第一张图 */
  cover?: string;
  /** 上次推送得到的草稿 media_id；给了就覆盖那篇，不新建 */
  draftMediaId?: string;
  /** 推送到的公众号 AppID（封面素材按公众号区分） */
  appId?: string;
  /** 上次推送到这个公众号时记下的封面素材；封面没换就直接用 */
  coverMedia?: CoverMedia;
  onProgress?: (progress: PushProgress) => void;
}
export interface PushResult {
  mediaId: string;
  /** true：覆盖了上次的草稿；false：新建了一篇 */
  updated: boolean;
  images: number;
  /** 这次用的封面素材，存进文章元数据，下次复用 */
  cover: CoverMedia;
  notes: string[];
}

/** 同一次运行里上传过的图片不再重复上传（重试时很有用） */
const uploadedImages = new Map<string, string>();
/** 同一次运行里传过的封面素材：公众号 AppID + 封面 → media_id */
const uploadedCovers = new Map<string, string>();

export async function pushToDraftBox(options: PushOptions, bridge = getWechatBridge()): Promise<PushResult> {
  if (!bridge) throw new Error('推送到草稿箱只能在桌面版里使用。');
  const notes: string[] = [];
  const { root } = buildWechatCopyRoot(options.element);
  // 去掉复制用的首尾哨兵空行（草稿接口不经过浏览器选区，用不到）
  for (const edge of [root.firstElementChild, root.lastElementChild]) {
    if (edge?.tagName === 'P' && edge.textContent === '\u200b') edge.remove();
  }

  // 1. 正文图片逐张上传，换成公众号的图片地址
  const images = [...root.querySelectorAll<HTMLImageElement>('img')].filter((image) => image.getAttribute('src'));
  const sources = [...new Set(images.map((image) => image.getAttribute('src')!))];
  let converted = 0;
  for (let index = 0; index < sources.length; index++) {
    options.onProgress?.({ step: 'images', done: index, total: sources.length });
    const src = sources[index];
    let url = uploadedImages.get(src);
    if (!url) {
      try {
        const source = await readSource(src, bridge);
        if (source.type === 'image/gif') notes.push('动图会变成静态图（公众号正文图片接口只收 JPG / PNG）。');
        const ready = await toUploadable(source);
        if (ready.converted) converted++;
        url = await unwrap(bridge.uploadContentImage(await asUploadFile(ready.blob, `image-${index + 1}`)));
        uploadedImages.set(src, url);
      } catch (error) {
        throw new Error(`第 ${index + 1} 张图片没传上去：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    images.filter((image) => image.getAttribute('src') === src).forEach((image) => {
      image.setAttribute('src', url!);
      image.removeAttribute('srcset');
    });
  }
  options.onProgress?.({ step: 'images', done: sources.length, total: sources.length });
  if (converted) notes.push(`${converted} 张图片转换或压缩成了公众号支持的格式。`);

  // 2. 正文
  // 规整掉草稿接口会回 45166 的写法（页内锚点、style 里的单引号、预览专用属性）
  const prepared = prepareDraftContent(root.innerHTML);
  const { content } = prepared;
  if (prepared.bytes >= MAX_CONTENT_BYTES) throw new Error(`${describeContentSize(prepared)}，公众号放不下。可以减少组件或拆成两篇。`);

  // 3. 封面 + 保存草稿：封面没换就复用上次的素材，不往素材库里重复传
  const coverSrc = options.cover || sources[0];
  if (!coverSrc) throw new Error('需要一张封面图：正文里没有图片，请在上面上传一张封面。');
  const key = coverKey(coverSrc);
  const cacheKey = `${options.appId ?? ''}\n${key}`;
  const cached = uploadedCovers.get(cacheKey);
  const known = options.coverMedia?.key === key ? options.coverMedia : cached ? { key, mediaId: cached } : undefined;
  const uploadCover = async () => {
    options.onProgress?.({ step: 'cover', done: 0, total: 1 });
    try {
      const cover = await toUploadable(await readSource(coverSrc, bridge), 2 * 1024 * 1024);
      const { mediaId } = await unwrap(bridge.uploadCover(await asUploadFile(cover.blob, 'cover')));
      uploadedCovers.set(cacheKey, mediaId);
      return mediaId;
    } catch (error) {
      throw new Error(`封面没传上去：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      options.onProgress?.({ step: 'cover', done: 1, total: 1 });
    }
  };
  const saveDraft = async (thumbMediaId: string) => {
    options.onProgress?.({ step: 'draft', done: 0, total: 1 });
    try {
      return await unwrap(bridge.saveDraft({
        title: options.title.trim(),
        author: options.author?.trim(),
        digest: options.digest?.trim(),
        content,
        sourceUrl: options.sourceUrl?.trim(),
        thumbMediaId,
        openComment: options.openComment,
      }, options.draftMediaId));
    } catch (error) {
      if (isInvalidMedia(error)) {
        uploadedCovers.delete(cacheKey);
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      // 45166 不说是哪里不合法，至少把正文大小带上
      if (/45166/.test(message)) throw new Error(`${message}（${describeContentSize(prepared)}）`);
      throw error;
    }
  };
  const { result: { mediaId, updated }, mediaId: thumbMediaId } = await saveWithCover({ key, known, upload: uploadCover, save: saveDraft });
  if (options.draftMediaId && !updated) notes.push('上次推送的草稿已经不在了（可能已删除或已发表），这次新建了一篇。');
  options.onProgress?.({ step: 'draft', done: 1, total: 1 });
  return { mediaId, updated, images: sources.length, cover: { key, mediaId: thumbMediaId }, notes: [...new Set(notes)] };
}
