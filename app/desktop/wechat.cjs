'use strict';
// 公众号接口的实现在 wechat-core.mjs（Electron 和 Tauri 共用）；这里只是给 Electron 主进程 require 用的入口。
module.exports = require('./wechat-core.mjs');
