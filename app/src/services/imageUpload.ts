/**
 * 图片上传：只走 PicGo。
 *
 * 正文里不再嵌 Base64：粘贴的截图、AI 配图、信息图都交给本机运行的 PicGo
 * （PicGo-Server，默认 http://127.0.0.1:36677/upload），用 PicGo 里配好的图床上传，
 * 正文里只留公开链接。PicGo 没打开或上传失败时直接报错，不再悄悄嵌成 Base64。
 */

const PICGO_CONFIG_KEY = 'picgo_upload_config';

/** PicGo 桌面端自带的上传服务（PicGo-Server），默认 http://127.0.0.1:36677/upload */
export interface PicgoConfig {
  url: string;
  /** PicGo 设置了 Server 密钥时填写 */
  secret: string;
  /** 指定 PicGo 里保存的图床配置名；留空用 PicGo 当前默认图床 */
  configName: string;
  /** 图库（常用图片和动图）单独用的配置名；留空和文章配图用同一套 */
  galleryConfigName: string;
}

export const DEFAULT_PICGO_CONFIG: PicgoConfig = { url: 'http://127.0.0.1:36677/upload', secret: '', configName: '', galleryConfigName: '' };

/** 图库上传用的配置：填了图库配置名就换成它，其余（地址、密钥）不变 */
export function galleryPicgoConfig(config: PicgoConfig): PicgoConfig {
  const gallery = (config.galleryConfigName ?? '').trim();
  return gallery ? { ...config, configName: gallery } : config;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export const loadPicgoConfig = (): PicgoConfig => loadJson(PICGO_CONFIG_KEY, DEFAULT_PICGO_CONFIG);
export const savePicgoConfig = (config: PicgoConfig) => localStorage.setItem(PICGO_CONFIG_KEY, JSON.stringify(config));

/* ============================================================
 * PicGo
 * ============================================================ */

function picgoUrl(config: PicgoConfig): string {
  const url = new URL(config.url.trim() || DEFAULT_PICGO_CONFIG.url);
  if (config.configName.trim()) url.searchParams.set('configName', config.configName.trim());
  return url.toString();
}

const picgoHeaders = (config: PicgoConfig): Record<string, string> =>
  config.secret.trim() ? { Authorization: `Bearer ${config.secret.trim()}` } : {};

/** 纯函数：PicGo 返回 { success, result: [url] }，失败时带 message */
export function parsePicgoResponse(body: unknown): string {
  const data = body as { success?: boolean; result?: unknown[]; message?: string };
  const url = Array.isArray(data?.result) ? data.result[0] : undefined;
  if (data?.success && typeof url === 'string' && url) return url;
  throw new Error(data?.message ? `PicGo 上传失败：${data.message}` : 'PicGo 上传失败，请在 PicGo 里查看日志。');
}

const picgoNetworkHint = 'PicGo 连接不上：请确认 PicGo 已打开，并在「PicGo 设置 → 设置 Server」中开启了 Server。网页版里 PicGo 2.x 可能不允许直接调用，可以升级到 3.x 或改用桌面版。';

export async function uploadImageToPicgo(blob: Blob, config: PicgoConfig, fileName = defaultImageName(blob)): Promise<string> {
  const form = new FormData();
  form.append('files', blob, fileName);
  let response: Response;
  try {
    response = await fetch(picgoUrl(config), { method: 'POST', headers: picgoHeaders(config), body: form });
  } catch {
    throw new Error(picgoNetworkHint);
  }
  if (response.status === 401) throw new Error('PicGo 拒绝了请求：Server 密钥不对，请检查设置里的“PicGo 密钥”。');
  const body = await response.json().catch(() => null);
  return parsePicgoResponse(body);
}

/** 只检查、不上传：用 PicGo 的心跳接口确认上传服务在线（心跳不校验密钥，密钥对不对要等第一次上传才知道） */
export async function checkPicgoConfig(config: PicgoConfig): Promise<string> {
  const heartbeat = new URL('/heartbeat', config.url.trim() || DEFAULT_PICGO_CONFIG.url).toString();
  let body: { success?: boolean; result?: string } | null = null;
  try {
    const response = await fetch(heartbeat, { method: 'POST' });
    body = await response.json().catch(() => null);
  } catch {
    throw new Error(picgoNetworkHint);
  }
  if (!body?.success) throw new Error('这个地址有服务在响应，但不像 PicGo，请检查地址和端口。');
  return 'PicGo 已连接。上传会使用 PicGo 当前的图床设置' + (config.configName.trim() ? `（配置：${config.configName.trim()}）` : '') + '。';
}

function defaultImageName(blob: Blob): string {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : blob.type === 'image/gif' ? 'gif' : 'jpg';
  return `luobo-${stamp}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
}

/** 统一上传入口：交给 PicGo，返回公开链接；失败时抛出可以照着做的中文说明 */
export async function uploadImageBlob(blob: Blob): Promise<string> {
  return uploadImageToPicgo(blob, loadPicgoConfig());
}

/** 图库里的图：传到图库单独的图床配置（没设就和文章配图一样） */
export async function uploadGalleryBlob(blob: Blob): Promise<string> {
  return uploadImageToPicgo(blob, galleryPicgoConfig(loadPicgoConfig()));
}
