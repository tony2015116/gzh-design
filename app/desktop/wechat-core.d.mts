/** wechat-core.mjs 的类型声明（给 Tauri 版页面代码用） */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface WechatCredentials { appId: string; secret: string }
export interface WechatImageFile { bytes: Uint8Array; mime: string; filename: string }
export interface WechatArticle {
  title: string;
  author?: string;
  digest?: string;
  content: string;
  sourceUrl?: string;
  thumbMediaId: string;
  openComment?: boolean;
}

export class WechatError extends Error {
  code: number;
  errmsg: string;
}

export interface WechatClient {
  getToken(credentials: WechatCredentials, options?: { forceRefresh?: boolean }): Promise<string>;
  testConnection(credentials: WechatCredentials): Promise<boolean>;
  uploadContentImage(credentials: WechatCredentials, file: WechatImageFile): Promise<string>;
  uploadCover(credentials: WechatCredentials, file: WechatImageFile): Promise<{ mediaId: string; url: string }>;
  addDraft(credentials: WechatCredentials, article: WechatArticle): Promise<string>;
  updateDraft(credentials: WechatCredentials, mediaId: string, article: WechatArticle): Promise<string>;
  draftExists(credentials: WechatCredentials, mediaId: string): Promise<boolean>;
  saveDraft(credentials: WechatCredentials, article: WechatArticle, mediaId?: string): Promise<{ mediaId: string; updated: boolean }>;
  listDrafts(credentials: WechatCredentials, offset?: number, count?: number): Promise<DraftPage>;
  getDraft(credentials: WechatCredentials, mediaId: string): Promise<DraftNewsItem[]>;
  draftInfo(credentials: WechatCredentials, mediaId: string): Promise<{ exists: boolean; title: string; updateTime: number | null }>;
}

/** 草稿里的一篇图文 */
export interface DraftNewsItem {
  title: string;
  author: string;
  digest: string;
  /** 列表里是空的，getDraft 才有 */
  content: string;
  thumbUrl: string;
  /** 发表前是空的 */
  url: string;
}
export interface DraftItem {
  mediaId: string;
  /** 最后修改时间，秒 */
  updateTime: number;
  articles: DraftNewsItem[];
}
export interface DraftPage {
  /** 草稿箱里一共多少篇 */
  total: number;
  items: DraftItem[];
}

export function createWechatClient(options: {
  fetch: FetchLike;
  FormData: typeof FormData;
  Blob: typeof Blob;
  apiBase?: string;
  now?: () => number;
  requestToken?: (credentials: WechatCredentials, options: { forceRefresh: boolean }) => Promise<Response>;
}): WechatClient;

export function explain(code: number, errmsg?: string): string;
export function fetchEgressIp(fetchImpl: FetchLike, services?: string[], timeoutMs?: number): Promise<string>;
export function checkImageFile(file: unknown): WechatImageFile;
export function fetchImageBytes(fetchImpl: FetchLike, url: string): Promise<{ bytes: Uint8Array; mime: string }>;
export function fetchPageHtml(fetchImpl: FetchLike, url: string): Promise<{ html: string; url: string }>;
export const BROWSER_UA: string;
