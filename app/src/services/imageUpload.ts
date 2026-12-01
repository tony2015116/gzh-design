/** Generic CDN endpoint config (legacy) */
export interface CdnConfig {
  uploadUrl: string;
  fieldName: string;
  headers: string;        // JSON string
  responsePath: string;   // dot-separated path, e.g. "data.url"
}

/* ============================================================
 * Persistence helpers
 * ============================================================ */

export type UploadMode = 'base64' | 'picgo' | 'github' | 'custom';

const UPLOAD_MODE_KEY = 'upload_mode';
const CDN_CONFIG_KEY = 'cdn_upload_config';
const PICGO_CONFIG_KEY = 'picgo_upload_config';
const GITHUB_CONFIG_KEY = 'github_upload_config';
const UPLOAD_MODES: UploadMode[] = ['base64', 'picgo', 'github', 'custom'];

export function loadUploadMode(): UploadMode {
  const value = localStorage.getItem(UPLOAD_MODE_KEY) as UploadMode | null;
  return value && UPLOAD_MODES.includes(value) ? value : 'base64';
}

export function saveUploadMode(mode: UploadMode): void {
  localStorage.setItem(UPLOAD_MODE_KEY, mode);
}

/** PicGo 桌面端自带的上传服务（PicGo-Server），默认 http://127.0.0.1:36677/upload */
export interface PicgoConfig {
  url: string;
  /** PicGo 设置了 Server 密钥时填写 */
  secret: string;
  /** 指定 PicGo 里保存的图床配置名；留空用 PicGo 当前默认图床 */
  configName: string;
}

export const DEFAULT_PICGO_CONFIG: PicgoConfig = { url: 'http://127.0.0.1:36677/upload', secret: '', configName: '' };

/** 与 PicGo 的 GitHub 图床配置一一对应，生成的链接格式也相同 */
export interface GithubConfig {
  /** owner/repo */
  repo: string;
  branch: string;
  /** 存储路径，例如 img/ */
  path: string;
  token: string;
  /** 自定义域名，例如 https://cdn.jsdelivr.net/gh/owner/repo@main */
  customUrl: string;
}

export const DEFAULT_GITHUB_CONFIG: GithubConfig = { repo: '', branch: 'main', path: '', token: '', customUrl: '' };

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
export const loadGithubConfig = (): GithubConfig => loadJson(GITHUB_CONFIG_KEY, DEFAULT_GITHUB_CONFIG);
export const saveGithubConfig = (config: GithubConfig) => localStorage.setItem(GITHUB_CONFIG_KEY, JSON.stringify(config));

// --- CDN Config (legacy) ---
export function loadCdnConfig(): CdnConfig | null {
  const raw = localStorage.getItem(CDN_CONFIG_KEY);
  if (!raw) return null;
  try {
    const cfg = JSON.parse(raw) as CdnConfig;
    if (!cfg.uploadUrl?.trim()) return null;
    return cfg;
  } catch {
    return null;
  }
}
export function saveCdnConfig(config: CdnConfig): void {
  localStorage.setItem(CDN_CONFIG_KEY, JSON.stringify(config));
}

/* ============================================================
 * Image Compression (front-end, keeps base64 drafts and uploads small)
 * ============================================================ */

/**
 * Compress an image File to a JPEG Blob.
 * - maxWidth: 缩放到这个最大宽度 (default 1000px, 公众号正文实际宽度 677px)
 * - quality:  JPEG 质量 0-1 (default 0.80, 偏重体积节省)
 */
export function compressImageToBlob(
  file: File,
  maxWidth = 1000,
  quality = 0.80,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('无法读取图片文件'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('无法解析图片'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context 创建失败'));
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) resolve(blob);
            else reject(new Error('图片压缩失败'));
          },
          'image/jpeg',
          quality,
        );
      };
      if (event.target?.result) {
        img.src = event.target.result as string;
      }
    };
    reader.readAsDataURL(file);
  });
}

/* ============================================================
 * Upload functions
 * ============================================================ */

/**
 * Upload a Blob to a generic CDN endpoint.
 */
export async function uploadImageToCdn(blob: Blob, config: CdnConfig): Promise<string> {
  const formData = new FormData();
  const fieldName = config.fieldName?.trim() || 'file';
  formData.append(fieldName, blob, `image-${Date.now()}.jpg`);

  let extraHeaders: Record<string, string> = {};
  if (config.headers?.trim()) {
    try {
      extraHeaders = JSON.parse(config.headers);
    } catch {
      throw new Error('请求头 JSON 格式错误，请检查 CDN 设置');
    }
  }

  const response = await fetch(config.uploadUrl, {
    method: 'POST',
    headers: extraHeaders,
    body: formData,
  });

  if (!response.ok) {
    throw new Error(`上传失败: HTTP ${response.status} ${response.statusText}`);
  }

  const json = await response.json();
  const responsePath = config.responsePath?.trim() || 'url';
  const imageUrl = extractByPath(json, responsePath);

  if (!imageUrl) {
    throw new Error(`无法从响应中提取图片 URL (路径: ${responsePath})，返回数据: ${JSON.stringify(json).substring(0, 200)}`);
  }

  return imageUrl;
}

/* ============================================================
 * Internal helpers
 * ============================================================ */

function extractByPath(obj: unknown, path: string): string | null {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object') return null;
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : null;
}

/* ============================================================
 * PicGo / GitHub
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

const picgoNetworkHint = 'PicGo 连接不上：请确认 PicGo 已打开，并在「PicGo 设置 → 设置 Server」中开启了 Server。PicGo 2.x 可能不允许本软件直接调用，可以升级到 3.x，或改用「GitHub 直传」。';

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

/** 纯函数：与 PicGo 的 GitHub 图床生成同样的地址 */
export function githubImageUrls(config: GithubConfig, fileName: string) {
  const filePath = `${config.path.trim()}${fileName}`.replace(/^\/+/, '');
  const repo = config.repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
  const branch = config.branch.trim() || 'main';
  return {
    apiUrl: `https://api.github.com/repos/${repo}/contents/${filePath.split('/').map(encodeURIComponent).join('/')}`,
    publicUrl: config.customUrl.trim()
      ? `${config.customUrl.trim().replace(/\/+$/, '')}/${filePath}`
      : `https://raw.githubusercontent.com/${repo}/${branch}/${filePath}`,
    filePath,
    repo,
    branch,
  };
}

const blobToBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
};

export async function uploadImageToGithub(blob: Blob, config: GithubConfig, fileName = defaultImageName(blob)): Promise<string> {
  if (!config.repo.trim() || !config.token.trim()) throw new Error('GitHub 图床还没配置好：需要仓库和 Token。');
  const urls = githubImageUrls(config, fileName);
  let response: Response;
  try {
    response = await fetch(urls.apiUrl, {
      method: 'PUT',
      headers: { Authorization: `token ${config.token.trim()}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Upload by 公众号排版工作台', branch: urls.branch, content: await blobToBase64(blob) }),
    });
  } catch {
    throw new Error('连不上 GitHub，请检查网络。');
  }
  // 422：同名文件已存在，与 PicGo 一样视为已上传
  if (response.ok || response.status === 422) return urls.publicUrl;
  const body = await response.json().catch(() => null) as { message?: string } | null;
  if (response.status === 401) throw new Error('GitHub Token 无效或已过期。');
  if (response.status === 403 || response.status === 404) throw new Error(`GitHub 拒绝上传（HTTP ${response.status}）：请确认仓库名正确，且 Token 有该仓库的写入权限。`);
  throw new Error(`GitHub 上传失败（HTTP ${response.status}）${body?.message ? `：${body.message}` : ''}`);
}

/** 只检查、不上传：确认仓库、分支和写入权限 */
export async function checkGithubConfig(config: GithubConfig): Promise<string> {
  const { repo, branch } = githubImageUrls(config, 'x');
  if (!repo || !config.token.trim()) throw new Error('请先填写仓库和 Token。');
  const headers = { Authorization: `token ${config.token.trim()}`, Accept: 'application/vnd.github+json' };
  const repoResponse = await fetch(`https://api.github.com/repos/${repo}`, { headers });
  if (repoResponse.status === 401) throw new Error('Token 无效或已过期。');
  if (!repoResponse.ok) throw new Error(`找不到仓库 ${repo}（HTTP ${repoResponse.status}），或 Token 没有访问它的权限。`);
  const info = await repoResponse.json() as { permissions?: { push?: boolean }; private?: boolean };
  if (info.permissions && !info.permissions.push) throw new Error('Token 对这个仓库没有写入权限。');
  const branchResponse = await fetch(`https://api.github.com/repos/${repo}/branches/${encodeURIComponent(branch)}`, { headers });
  if (!branchResponse.ok) throw new Error(`仓库里没有分支 ${branch}。`);
  return info.private ? '连接正常。注意：这是私有仓库，图片链接别人可能打不开，公众号也无法读取。' : '连接正常，可以上传。';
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

/** 当前设置是否会把图片传到网上（否则嵌成 Base64） */
export function hasRemoteUpload(): boolean {
  const mode = loadUploadMode();
  if (mode === 'picgo') return true;
  if (mode === 'github') { const config = loadGithubConfig(); return Boolean(config.repo.trim() && config.token.trim()); }
  if (mode === 'custom') return loadCdnConfig() !== null;
  return false;
}

/** 统一上传入口：按当前设置上传，返回公开链接；未配置图床时抛错，由调用方退回 Base64 */
export async function uploadImageBlob(blob: Blob): Promise<string> {
  const mode = loadUploadMode();
  if (mode === 'picgo') return uploadImageToPicgo(blob, loadPicgoConfig());
  if (mode === 'github') return uploadImageToGithub(blob, loadGithubConfig());
  if (mode === 'custom') {
    const config = loadCdnConfig();
    if (config) return uploadImageToCdn(blob, config);
  }
  throw new Error('没有配置图床。');
}
