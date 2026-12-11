/**
 * Tauri 版桌面端的页面侧桥接：在 Tauri 里运行时，装上和 Electron 版 preload 一样的 window.gzhDesktop，
 * 工作台其余代码不需要知道自己跑在哪个桌面框架里。
 *
 * 和 Electron 版的对应关系：
 * - 不受跨域限制的请求：Electron 在网络层补 CORS 头（desktop/cors.cjs）；这里接管 fetch，
 *   跨域的 http(s) 请求改由 Rust 发（tauri-plugin-http），流式响应（AI 打字效果）照常。
 * - 公众号接口：同一份 desktop/wechat-core.mjs。AppSecret 留在 Rust（系统凭据管理器），
 *   换 access_token 也在 Rust 里做（wechat_stable_token），页面拿不到 AppSecret。
 * - 外部链接：用系统浏览器打开（tauri-plugin-opener）。
 * - 文件下载：<a download> 在 WebView2 里不可靠，改成「另存为」对话框（save_file 命令），见 saveFile.ts。
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { openUrl } from '@tauri-apps/plugin-opener';
import { checkImageFile, createWechatClient, fetchEgressIp, fetchImageBytes, fetchPageHtml } from '../../desktop/wechat-core.mjs';
import type { DesktopWebBridge, WechatBridge, WechatCredentialsInfo } from '../services/wechatDraft';
import type { AgentBridge, AgentInfo, AgentModelList, AgentRawEvent } from '../features/agent/agentBridge';
import type { ImagesInfo, LocalImagesBridge } from '../features/images/localImages';

type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 和 Electron 的 ipcMain.handle 一样，统一成 { ok, data } / { ok: false, error } */
async function settle<T>(job: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await job() };
  } catch (error) {
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error);
    const code = typeof (error as { code?: unknown })?.code === 'number' ? (error as { code: number }).code : undefined;
    return { ok: false, error: message, code };
  }
}

/**
 * 这次请求要不要交给 Rust：只管跨域的 http(s) 请求，同源资源、data: / blob: 照旧。
 *
 * *.localhost 是 Tauri 自己的地址，必须放过：Windows 上页面和 Rust 的通信本身就是
 * fetch('http://ipc.localhost/…')，要是也转交给 Rust，而「转交」又要走这条通信，
 * 就会无限循环，页面卡在启动前一片空白。资源地址 asset.localhost、页面 tauri.localhost 同理。
 * 用户自己配的 http://localhost:36677（PicGo）不是子域名，照常转交。
 */
export function shouldProxy(url: string, pageOrigin: string): boolean {
  try {
    const target = new URL(url, pageOrigin);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
    if (target.hostname.endsWith('.localhost')) return false;
    return target.origin !== pageOrigin;
  } catch {
    return false;
  }
}

function installFetch() {
  const nativeFetch = window.fetch.bind(window);
  const proxied: typeof window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!shouldProxy(url, window.location.origin)) return nativeFetch(input, init);
    return tauriFetch(input, init);
  };
  window.fetch = proxied;
  return proxied;
}

/** 新窗口打开的链接（target=_blank、window.open）交给系统浏览器 */
function installExternalLinks() {
  const external = (href: string | null | undefined) => {
    if (!href) return false;
    try {
      const url = new URL(href, window.location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== window.location.origin;
    } catch {
      return false;
    }
  };
  document.addEventListener('click', (event) => {
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor || anchor.hasAttribute('download') || !external(anchor.href)) return;
    event.preventDefault();
    void openUrl(anchor.href);
  }, true);
  window.open = ((url?: string | URL) => {
    const href = url ? String(url) : '';
    if (external(href)) void openUrl(new URL(href, window.location.href).href);
    return null;
  }) as typeof window.open;
}

function createBridges(fetchImpl: typeof window.fetch, apiBase: string) {
  const client = createWechatClient({
    fetch: fetchImpl,
    apiBase,
    FormData,
    Blob,
    requestToken: async (_credentials: unknown, { forceRefresh }: { forceRefresh: boolean }) => {
      const raw = await invoke<{ status: number; body: string }>('wechat_stable_token', { forceRefresh });
      return new Response(raw.body, { status: raw.status });
    },
  });
  /** AppSecret 不在页面里：credentials 只带 AppID，secret 留空，token 由 Rust 去换 */
  const credentials = async () => {
    const info = await invoke<WechatCredentialsInfo>('credentials_get');
    if (!info.configured || !info.appId) throw new Error('还没有填写公众号的 AppID 和 AppSecret。');
    return { appId: info.appId, secret: '' };
  };

  const wechat: WechatBridge = {
    getCredentials: () => settle(() => invoke<WechatCredentialsInfo>('credentials_get')),
    saveCredentials: (value) => settle(() => invoke<WechatCredentialsInfo>('credentials_save', { appId: value.appId, secret: value.secret ?? '' })),
    clearCredentials: () => settle(() => invoke<WechatCredentialsInfo>('credentials_clear')),
    testConnection: () => settle(async () => client.testConnection(await credentials())),
    egressIp: () => settle(() => fetchEgressIp(fetchImpl)),
    fetchImage: (url) => settle(() => fetchImageBytes(fetchImpl, url)),
    uploadContentImage: (file) => settle(async () => client.uploadContentImage(await credentials(), checkImageFile(file))),
    uploadCover: (file) => settle(async () => client.uploadCover(await credentials(), checkImageFile(file))),
    saveDraft: (article, mediaId) => settle(async () => {
      if (!article?.title || !article?.content || !article?.thumbMediaId) throw new Error('标题、正文和封面都不能为空。');
      return client.saveDraft(await credentials(), article, mediaId || undefined);
    }),
    listDrafts: (offset, count) => settle(async () => client.listDrafts(await credentials(), offset, count)),
    getDraft: (mediaId) => settle(async () => {
      if (!mediaId) throw new Error('缺少草稿 id。');
      return client.getDraft(await credentials(), mediaId);
    }),
  };
  const web: DesktopWebBridge = {
    fetchPage: (url) => settle(() => fetchPageHtml(fetchImpl, url)),
  };
  return { wechat, web, agent: createAgentBridge(), images: createImagesBridge() };
}

/** 本机 images/ 文件夹：命令在 src-tauri/src/images.rs；图片内容走原始字节，不经过 JSON */
function createImagesBridge(): LocalImagesBridge {
  return {
    info: () => settle(() => invoke<ImagesInfo>('images_info')),
    list: () => settle(() => invoke<string[]>('images_list')),
    write: (name, bytes) => settle(() => invoke<string>('images_write', bytes, { headers: { 'x-file-name': encodeURIComponent(name) } })),
    read: (name) => settle(async () => {
      const buffer = await invoke<ArrayBuffer>('images_read', { name });
      return { bytes: new Uint8Array(buffer), mime: '' };
    }),
    chooseDir: () => settle(() => invoke<ImagesInfo | null>('images_choose_dir')),
    resetDir: () => settle(() => invoke<ImagesInfo>('images_reset_dir')),
    openDir: () => settle(() => invoke<void>('images_open_dir')),
  };
}

/** 本机 agent：命令在 src-tauri/src/agent.rs，输出通过 agent:event 事件推过来 */
function createAgentBridge(): AgentBridge {
  return {
    probe: () => settle(() => invoke<AgentInfo[]>('agent_probe')),
    models: (kind) => settle(() => invoke<AgentModelList>('agent_models', { kind })),
    run: (request) => settle(() => invoke<{ runId: string; dir: string }>('agent_run', { request })),
    read: (articleId, file) => settle(() => invoke<string>('agent_read', { articleId, file: file ?? null })),
    stop: (runId) => settle(() => invoke<void>('agent_stop', { runId })),
    onEvent: (callback) => {
      let off: (() => void) | null = null;
      let cancelled = false;
      void listen<AgentRawEvent>('agent:event', (event) => callback(event.payload)).then((unlisten) => {
        if (cancelled) unlisten(); else off = unlisten;
      });
      return () => { cancelled = true; off?.(); };
    },
  };
}

/** 在 Tauri 里运行时调用一次（main.tsx），渲染之前装好 */
const DEFAULT_API_BASE = 'https://api.weixin.qq.com';

/** 最多等 ms 毫秒；超时就用默认值，绝不让启动卡住 */
function withTimeout<T>(job: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([job.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

export async function installTauriBridge() {
  const fetchImpl = installFetch();
  installExternalLinks();
  const apiBase = await withTimeout(invoke<string>('wechat_api_base'), 3000, DEFAULT_API_BASE);
  window.gzhDesktop = createBridges(fetchImpl, apiBase);
}
