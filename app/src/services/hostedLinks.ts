/**
 * 本机图片 → 图床链接：复制正文、导出图床链接版时按需把本机 images/ 里的图传到 PicGo。
 *
 * - 正文不改：只换复制出去、导出去的那一份；
 * - 记一张对照表（文件名 → 内容指纹 + 图床链接），同一张图不重复上传；图片改过（指纹变了）就重新传；
 * - 「把图床图片下载到本机」时也记一笔：以后复制直接用原来的图床链接。
 *
 * 对照表存在 localStorage，会跟着「设置 → 数据」的备份走。
 */
import { localImageName, readLocalImage } from '../features/images/localImages';
import { checkPicgoConfig, loadPicgoConfig, uploadImageBlob } from './imageUpload';
import { prepareImage } from './imagePrepare';

const KEY = 'luobo_hosted_links_v1';
/** 最多记这么多张，太旧的丢掉（丢了也只是下次复制时再传一次） */
const MAX_ENTRIES = 3000;

export interface HostedLink { hash: string; url: string; at: number }
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadHostedLinks(store: Store | null = defaultStore()): Record<string, HostedLink> {
  try {
    const raw = JSON.parse(store?.getItem(KEY) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, HostedLink> = {};
    for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
      const entry = value as Partial<HostedLink>;
      if (typeof entry?.hash === 'string' && typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url)) out[name] = { hash: entry.hash, url: entry.url, at: Number(entry.at) || 0 };
    }
    return out;
  } catch {
    return {};
  }
}

export function rememberHostedLink(name: string, hash: string, url: string, store: Store | null = defaultStore(), now = Date.now()) {
  const links = loadHostedLinks(store);
  links[name] = { hash, url, at: now };
  const names = Object.keys(links);
  if (names.length > MAX_ENTRIES) {
    names.sort((a, b) => links[a].at - links[b].at).slice(0, names.length - MAX_ENTRIES).forEach((old) => delete links[old]);
  }
  try { store?.setItem(KEY, JSON.stringify(links)); } catch { /* 存不下：下次复制时再传一次 */ }
}

/** 图片内容的指纹（SHA-256） */
export async function contentHash(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface HostResult {
  /** 文件名 → 图床链接（这次能用的） */
  links: Record<string, string>;
  /** 这次新传的 */
  uploaded: number;
  /** 以前传过、直接用的 */
  reused: number;
  failed: Array<{ name: string; reason: string }>;
}

export interface HostDeps {
  read: (name: string) => Promise<Blob>;
  /** 传到 PicGo，返回链接（调用方先压到图床能收的大小） */
  upload: (blob: Blob) => Promise<string>;
  /** PicGo 在不在线；只有真要上传时才问 */
  online: () => Promise<boolean>;
  store?: Store | null;
}

export class PicgoOfflineError extends Error {
  /** 还要传的张数 */
  readonly pending: number;
  constructor(pending: number) {
    super('PicGo 没连上');
    this.pending = pending;
  }
}

/**
 * 把这些本机图片换成图床链接：传过且没改过的直接用，其余的传到 PicGo。
 * 有要传的、但 PicGo 不在线时抛 PicgoOfflineError（调用方问用户怎么办）。
 */
export async function hostLocalImages(names: string[], deps: HostDeps): Promise<HostResult> {
  const store = deps.store === undefined ? defaultStore() : deps.store;
  const known = loadHostedLinks(store);
  const result: HostResult = { links: {}, uploaded: 0, reused: 0, failed: [] };
  const toUpload: Array<{ name: string; blob: Blob; hash: string }> = [];
  for (const name of [...new Set(names)]) {
    try {
      const blob = await deps.read(name);
      const hash = await contentHash(blob);
      const entry = known[name];
      if (entry && entry.hash === hash) { result.links[name] = entry.url; result.reused++; continue; }
      toUpload.push({ name, blob, hash });
    } catch (error) {
      result.failed.push({ name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (toUpload.length && !(await deps.online().catch(() => false))) throw new PicgoOfflineError(toUpload.length);
  for (const item of toUpload) {
    try {
      const url = await deps.upload(item.blob);
      rememberHostedLink(item.name, item.hash, url, store);
      result.links[item.name] = url;
      result.uploaded++;
    } catch (error) {
      result.failed.push({ name: item.name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

/** 正文里引用了哪些本机图片（文件名，按出现顺序去重） */
export function localImageNamesIn(markdown: string): string[] {
  const names: string[] = [];
  for (const match of markdown.matchAll(/(?<=[("'=<])(?:\.\/)?images\/[^\s)"'<>]+/g)) {
    const name = localImageName(match[0]);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** 正文里的本机图片地址换成图床链接（Markdown 图片、HTML src、组件属性都算；没有链接的保持原样） */
export function replaceLocalRefs(markdown: string, links: Record<string, string>): string {
  if (!Object.keys(links).length) return markdown;
  return markdown.replace(/(?<=[("'=<])(?:\.\/)?images\/[^\s)"'<>]+/g, (ref) => {
    const name = localImageName(ref);
    return (name && links[name]) || ref;
  });
}

/** 正文里的某个网络图片地址换成本机路径（「下载到本机」用）；只换完整的地址，不碰以它开头的更长地址 */
export function replaceUrlRefs(markdown: string, replacements: Record<string, string>): string {
  let out = markdown;
  for (const [url, path] of Object.entries(replacements)) {
    const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`${escaped}(?=[\\s)"'<>]|$)`, 'g'), path);
  }
  return out;
}

/** 平时用的：读本机 images/、压到图床能收的大小再交给 PicGo */
export function defaultHostDeps(): HostDeps {
  return {
    read: (name) => readLocalImage(`images/${name}`),
    upload: async (blob) => uploadImageBlob(blob.type === 'image/gif' ? blob : await prepareImage(blob).catch(() => blob)),
    online: async () => { try { await checkPicgoConfig(loadPicgoConfig()); return true; } catch { return false; } },
  };
}
