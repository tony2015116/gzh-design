'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

/** 只暴露推送草稿箱需要的几个方法；AppSecret 只进不出，页面读不到。 */
contextBridge.exposeInMainWorld('gzhDesktop', {
  /** 从链接导入：由桌面端取网页 HTML（不受跨域限制，带普通浏览器 UA） */
  web: {
    fetchPage: (url) => invoke('web:fetch-page', url),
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
  },
});
