'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

/** 只暴露页面需要的几个方法；AppSecret 只进不出，页面读不到。 */
contextBridge.exposeInMainWorld('gzhDesktop', {
  /** 本机命令行 agent（claude / codex）：只能在每篇文章自己的工作目录里改 article.md */
  agent: {
    probe: () => invoke('agent:probe'),
    models: (kind) => invoke('agent:models', kind),
    run: (request) => invoke('agent:run', request),
    read: (articleId, file) => invoke('agent:read', articleId, file),
    stop: (runId) => invoke('agent:stop', runId),
    onEvent: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on('agent:event', listener);
      return () => ipcRenderer.removeListener('agent:event', listener);
    },
  },
  /** 从链接导入：由桌面端取网页 HTML（不受跨域限制，带普通浏览器 UA） */
  web: {
    fetchPage: (url) => invoke('web:fetch-page', url),
  },
  /** 本机 images/ 文件夹：只能按文件名读写这一个文件夹 */
  images: {
    info: () => invoke('images:info'),
    list: () => invoke('images:list'),
    write: (name, bytes) => invoke('images:write', name, bytes),
    read: (name) => invoke('images:read', name),
    chooseDir: () => invoke('images:choose-dir'),
    resetDir: () => invoke('images:reset-dir'),
    openDir: () => invoke('images:open-dir'),
  },
  wechat: {
    getCredentials: () => invoke('wechat:get-credentials'),
    saveCredentials: (value) => invoke('wechat:save-credentials', value),
    clearCredentials: () => invoke('wechat:clear-credentials'),
    egressIp: () => invoke('wechat:egress-ip'),
    testConnection: () => invoke('wechat:test'),
    fetchImage: (url) => invoke('wechat:fetch-image', url),
    uploadContentImage: (file) => invoke('wechat:upload-image', file),
    uploadCover: (file) => invoke('wechat:upload-cover', file),
    saveDraft: (article, mediaId) => invoke('wechat:save-draft', article, mediaId),
    listDrafts: (offset, count) => invoke('wechat:list-drafts', offset, count),
    getDraft: (mediaId) => invoke('wechat:get-draft', mediaId),
  },
});
