const { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { checkImageFile, createWechatClient, fetchEgressIp, fetchImageBytes, fetchPageHtml } = require('./wechat.cjs');
const { installCors } = require('./cors.cjs');
const { createAgent } = require('./agent.cjs');
const { createImageStore } = require('./images-store.cjs');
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
  handle('wechat:fetch-image', (url) => fetchImageBytes(net.fetch.bind(net), url));
  handle('wechat:upload-image', (file) => wechat.uploadContentImage(requireCredentials(), checkImageFile(file)));
  handle('wechat:upload-cover', (file) => wechat.uploadCover(requireCredentials(), checkImageFile(file)));
  handle('wechat:list-drafts', (offset, count) => wechat.listDrafts(requireCredentials(), Number(offset) || 0, Number(count) || 20));
  handle('wechat:get-draft', (mediaId) => {
    if (typeof mediaId !== 'string' || !mediaId) throw new Error('缺少草稿 id。');
    return wechat.getDraft(requireCredentials(), mediaId);
  });
  handle('wechat:save-draft', (article, mediaId) => {
    if (!article?.title || !article?.content || !article?.thumbMediaId) throw new Error('标题、正文和封面都不能为空。');
    return wechat.saveDraft(requireCredentials(), article, typeof mediaId === 'string' && mediaId ? mediaId : undefined);
  });
}

// —— 从链接导入 ——
function registerWebHandlers() {
  handle('web:fetch-page', (url) => fetchPageHtml(net.fetch.bind(net), url));
}

// —— 本机 images/ 文件夹：从链接导入的图片存在这里，见 images-store.cjs ——
function registerImageHandlers() {
  const store = createImageStore({ fs, path, dataDir: app.getPath('userData') });
  handle('images:info', () => store.info());
  handle('images:list', () => store.list());
  handle('images:write', (name, bytes) => store.write(name, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? [])));
  handle('images:read', (name) => store.read(name));
  handle('images:choose-dir', async () => {
    const [window] = BrowserWindow.getAllWindows();
    const options = { title: '选择存放图片的文件夹', defaultPath: store.dir(), properties: ['openDirectory', 'createDirectory'] };
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    return picked.canceled || !picked.filePaths[0] ? null : store.setDir(picked.filePaths[0]);
  });
  handle('images:reset-dir', () => store.resetDir());
  handle('images:open-dir', async () => {
    fs.mkdirSync(store.dir(), { recursive: true });
    const error = await shell.openPath(store.dir());
    if (error) throw new Error(error);
  });
}

// —— 本机命令行 agent（claude / codex），见 agent.cjs ——
function registerAgentHandlers() {
  const agent = createAgent({
    dataDir: app.getPath('userData'),
    send: (event) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('agent:event', event);
    },
  });
  handle('agent:probe', () => agent.probe());
  handle('agent:models', (kind) => agent.models(kind));
  handle('agent:run', (request) => agent.run(request ?? {}));
  handle('agent:read', (articleId, file) => agent.read(articleId, file));
  handle('agent:stop', (runId) => agent.stop(runId));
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
    registerAgentHandlers();
    registerImageHandlers();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
