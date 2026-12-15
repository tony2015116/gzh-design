/**
 * 桌面版（Tauri）的页面侧桥接：装上 window.gzhDesktop，工作台其余代码通过它用到本机能力；网页版没有它。
 *
 * - 不受跨域限制的请求：接管 fetch，跨域的 http(s) 请求改由 Rust 发（tauri-plugin-http），
 *   流式响应（AI 打字效果）照常。
 * - 公众号接口：同一份 desktop/wechat-core.mjs。AppSecret 留在 Rust（系统凭据管理器），
 *   换 access_token 也在 Rust 里做（wechat_stable_token），页面拿不到 AppSecret。
 * - 外部链接：用系统浏览器打开（tauri-plugin-opener）。
 * - 文件下载：<a download> 在 WebView2 里不可靠，改成「另存为」对话框（save_file 命令），见 saveFile.ts。
 */
import { invoke } from '@tauri-apps/api/core';
import type { SnapshotBridge, SnapshotInfo } from '../features/backup/snapshots';
import { listen } from '@tauri-apps/api/event';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { openUrl } from '@tauri-apps/plugin-opener';
import { checkImageFile, createWechatClient, fetchEgressIp, fetchImageBytes, fetchPageHtml } from '../../desktop/wechat-core.mjs';
import type { DesktopWebBridge, WechatBridge, WechatCredentialsInfo } from '../services/wechatDraft';
import type { AgentBridge, AgentInfo, AgentModelList, AgentRawEvent } from '../features/agent/agentBridge';
import type { ImagesInfo, LocalImagesBridge } from '../features/images/localImages';
import type { WorkspaceBridge, WorkspaceData, WorkspaceFile, WriteResult } from '../features/workspace/workspaceModel';
import type { LocalSkillBridge, RawLocalSkill } from '../skills/localSkill';

type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 统一成 { ok, data } / { ok: false, error } */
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
    draftInfo: (mediaId) => settle(async () => client.draftInfo(await credentials(), mediaId)),
    getDraft: (mediaId) => settle(async () => {
      if (!mediaId) throw new Error('缺少草稿 id。');
      return client.getDraft(await credentials(), mediaId);
    }),
  };
  const web: DesktopWebBridge = {
    fetchPage: (url) => settle(() => fetchPageHtml(fetchImpl, url)),
  };
  return { wechat, web, agent: createAgentBridge(), images: createImagesBridge(), workspace: createWorkspaceBridge(), skills: createSkillsBridge(), snapshots: createSnapshotsBridge() };
}

/** 导入前留底：命令在 src-tauri/src/snapshots.rs */
function createSnapshotsBridge(): SnapshotBridge {
  return {
    save: (name, json) => settle(() => invoke<void>('snapshot_save', { name, json })),
    list: () => settle(() => invoke<SnapshotInfo[]>('snapshot_list')),
    read: (name) => settle(() => invoke<string>('snapshot_read', { name })),
    openDir: () => settle(() => invoke<void>('snapshot_open_dir')),
  };
}

/** 从本机文件夹导入 Skill：命令在 src-tauri/src/skills.rs */
function createSkillsBridge(): LocalSkillBridge {
  return {
    defaultDirs: () => settle(() => invoke<string[]>('skills_default_dirs')),
    pickDir: () => settle(() => invoke<string | null>('skills_pick_dir')),
    scan: (dirs) => settle(() => invoke<RawLocalSkill[]>('skills_scan', { dirs })),
    filesFromDir: (id, src) => settle(() => invoke<void>('skill_files_from_dir', { id, src })),
    putFiles: (id, files) => settle(() => invoke<void>('skill_files_put', { id, files })),
    removeFiles: (id) => settle(() => invoke<void>('skill_files_remove', { id })),
    getFiles: (id) => settle(() => invoke<Array<{ path: string; data: number[] }>>('skill_files_get', { id })),
  };
}

/** 工作区（文章就是硬盘上的 .md 文件）：命令在 src-tauri/src/workspace.rs；参数名要和 Rust 一致 */
function createWorkspaceBridge(): WorkspaceBridge {
  let unlisten: (() => void) | null = null;
  return {
    recall: () => settle(() => invoke<string | null>('ws_recall')),
    pick: () => settle(() => invoke<string | null>('ws_pick')),
    open: (dir) => settle(() => invoke<WorkspaceData>('ws_open', { dir })),
    load: (dir) => settle(() => invoke<WorkspaceData>('ws_load', { dir })),
    read: (dir, path) => settle(() => invoke<WorkspaceFile>('ws_read', { dir, path })),
    write: (dir, path, content, baseUpdatedAt) => settle(() => invoke<WriteResult>('ws_write', { dir, path, content, baseUpdatedAt })),
    create: (dir, parent, name, content) => settle(() => invoke<{ path: string; updatedAt: number }>('ws_create', { dir, parent, name, content })),
    mkdir: (dir, parent, name) => settle(() => invoke<string>('ws_mkdir', { dir, parent, name })),
    rename: (dir, path, name) => settle(() => invoke<string>('ws_rename', { dir, path, name })),
    move: (dir, path, toParent) => settle(() => invoke<string>('ws_move', { dir, path, toParent })),
    trash: (dir, path) => settle(() => invoke<boolean>('ws_trash', { dir, path })),
    reveal: (dir, path) => settle(() => invoke<void>('ws_reveal', { dir, path })),
    watch: (dir, onChange) => settle(async () => {
      unlisten?.();
      unlisten = await listen<string[]>('workspace:changed', (event) => onChange(event.payload));
      await invoke<void>('ws_watch', { dir });
    }),
    dataRead: (dir, key) => settle(() => invoke<string | null>('ws_data_read', { dir, key })),
    dataWrite: (dir, key, json) => settle(() => invoke<void>('ws_data_write', { dir, key, json })),
    migrateImages: (dir) => settle(() => invoke<number>('ws_migrate_images', { dir })),
  };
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
