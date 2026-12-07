const { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createWechatClient, fetchEgressIp } = require('./wechat.cjs');
const { installCors } = require('./cors.cjs');
const { pathToFileURL } = require('node:url');

const scheme = 'luobo';
const appOrigin = `${scheme}://workbench`;
const entry = `${appOrigin}/index.html`;
const assets = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

async function serveAsset(request) {
  const url = new URL(request.url);
  if (url.host !== 'workbench' || request.method !== 'GET') return new Response(null, { status: 404 });

  let filename;
  try {
    filename = path.resolve(assets, '.' + decodeURIComponent(url.pathname));
    const relative = path.relative(assets, filename);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      return new Response(null, { status: 404 });
    }
  } catch {
    return new Response(null, { status: 400 });
  }

  try {
    return await net.fetch(pathToFileURL(filename).href);
  } catch {
    return new Response(null, { status: 404 });
  }
}

function openExternal(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      void shell.openExternal(url.href).catch(console.error);
    }
  } catch {
    // Ignore malformed article links.
  }
}

// —— 公众号草稿箱 ——
// AppSecret 用系统钥匙串（Windows DPAPI）加密后存在用户数据目录，页面只能写不能读。
const credentialsFile = () => path.join(app.getPath('userData'), 'wechat-credentials.json');
const wechat = createWechatClient({
  fetch: (url, init) => net.fetch(url, init),
  FormData,
  Blob,
  apiBase: process.env.GZH_WECHAT_API_BASE || 'https://api.weixin.qq.com',
});

function readCredentials() {
  try {
    const saved = JSON.parse(fs.readFileSync(credentialsFile(), 'utf8'));
    const secret = saved.encrypted
      ? safeStorage.decryptString(Buffer.from(saved.secret, 'base64'))
      : saved.secret;
    return { appId: String(saved.appId || ''), secret: String(secret || ''), encrypted: Boolean(saved.encrypted) };
  } catch {
    return null;
  }
}

function writeCredentials(appId, secret) {
  const encrypted = safeStorage.isEncryptionAvailable();
  const stored = encrypted ? safeStorage.encryptString(secret).toString('base64') : secret;
  fs.mkdirSync(path.dirname(credentialsFile()), { recursive: true });
  fs.writeFileSync(credentialsFile(), JSON.stringify({ appId, secret: stored, encrypted }), { mode: 0o600 });
  return encrypted;
}

function publicCredentials() {
  const saved = readCredentials();
  if (!saved?.appId) return { configured: false };
  return { configured: Boolean(saved.secret), appId: saved.appId, secretHint: saved.secret ? `••••${saved.secret.slice(-4)}` : '', encrypted: saved.encrypted };
}

function requireCredentials() {
  const saved = readCredentials();
  if (!saved?.appId || !saved.secret) throw new Error('还没有填写公众号的 AppID 和 AppSecret。');
  return saved;
}

/** 统一返回 { ok, data } / { ok: false, error }，避免 Electron 给错误信息加前缀 */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code }; }
  });
}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

function checkFile(file) {
  if (!file || !(file.bytes instanceof Uint8Array) || !file.bytes.length) throw new Error('图片数据是空的。');
  if (!/^image\/(png|jpe?g|gif|bmp)$/.test(file.mime)) throw new Error(`不支持的图片格式：${file.mime}`);
  return { bytes: file.bytes, mime: file.mime, filename: String(file.filename || 'image').replace(/[^\w.-]/g, '_').slice(0, 60) };
}

function registerWechatHandlers() {
  handle('wechat:get-credentials', () => publicCredentials());
  handle('wechat:save-credentials', (value) => {
    const appId = String(value?.appId || '').trim();
    if (!/^wx[0-9a-f]{16}$/i.test(appId)) throw new Error('AppID 格式不对，应该是 wx 开头的 18 位字符。');
    const secret = String(value?.secret || '').trim() || readCredentials()?.secret || '';
    if (!/^[0-9a-f]{32}$/i.test(secret)) throw new Error('AppSecret 格式不对，应该是 32 位字母和数字。');
    writeCredentials(appId, secret);
    return publicCredentials();
  });
  handle('wechat:clear-credentials', () => {
    fs.rmSync(credentialsFile(), { force: true });
    return { configured: false };
  });
  handle('wechat:test', () => wechat.testConnection(requireCredentials()));
  handle('wechat:egress-ip', () => fetchEgressIp(net.fetch.bind(net)));
  handle('wechat:fetch-image', async (url) => {
    const parsed = new URL(String(url));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('只能下载网络图片。');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await net.fetch(parsed.href, { signal: controller.signal });
      if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）：${parsed.href}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) throw new Error('图片超过 20MB，太大了。');
      return { bytes, mime: (response.headers.get('content-type') || '').split(';')[0].trim() };
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error(`图片下载超时：${parsed.href}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
  handle('wechat:upload-image', (file) => wechat.uploadContentImage(requireCredentials(), checkFile(file)));
  handle('wechat:upload-cover', (file) => wechat.uploadCover(requireCredentials(), checkFile(file)));
  handle('wechat:save-draft', (article, mediaId) => {
    if (!article?.title || !article?.content || !article?.thumbMediaId) throw new Error('标题、正文和封面都不能为空。');
    return wechat.saveDraft(requireCredentials(), article, typeof mediaId === 'string' && mediaId ? mediaId : undefined);
  });
}

// —— 从链接导入 ——
// 由桌面端直接取网页：公众号文章要用普通浏览器的 UA，否则会被当成爬虫弹「环境异常」验证页。
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const MAX_PAGE_BYTES = 10 * 1024 * 1024;

function registerWebHandlers() {
  handle('web:fetch-page', async (url) => {
    const parsed = new URL(String(url));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('只能导入 http / https 网页。');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await net.fetch(parsed.href, { signal: controller.signal, headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (!response.ok) throw new Error(`网页打不开（HTTP ${response.status}）。`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_PAGE_BYTES) throw new Error('网页超过 10MB，太大了。');
      return { html: new TextDecoder('utf-8').decode(bytes), url: response.url || parsed.href };
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('网页加载超时（20 秒）。');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 700,
    minHeight: 560,
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.cjs') },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (url === entry) return;
    event.preventDefault();
    openExternal(url);
  });
  void window.loadURL(entry);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    protocol.handle(scheme, serveAsset);
    // PicGo、AI 服务商不返回 CORS 头也能直接调用（见 cors.cjs）
    installCors(session.defaultSession, appOrigin);
    registerWechatHandlers();
    registerWebHandlers();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
