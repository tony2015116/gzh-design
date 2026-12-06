'use strict';
/**
 * 让工作台页面发出的请求不再受跨域限制。
 *
 * 页面直接调用 PicGo（127.0.0.1:36677）和 AI 服务商时，受浏览器同源策略约束：
 * 服务没有返回 CORS 头（PicGo 2.x、很多中转站），请求就被浏览器拦下，
 * 用户看到的只是「连接不上」。桌面版里请求本来就是从这台电脑直接发出的，
 * 跨域限制保护不了什么，只会挡路。
 *
 * 做法：在 Electron 的网络层给「从工作台页面发出的请求」补上 CORS 响应头，
 * 预检（OPTIONS）一律放行。页面代码不用改，流式输出、取消请求都照常工作；
 * 网页版不经过这里，行为不变。只处理来源是本应用页面的请求，别的不碰。
 */

const lower = (headers) => Object.fromEntries(Object.entries(headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
const first = (value) => (Array.isArray(value) ? value[0] : value);

/** 请求是不是工作台页面发出的 */
function isFromApp(details, appOrigin) {
  const headers = lower(details.requestHeaders);
  if (first(headers.origin) === appOrigin) return true;
  return typeof details.referrer === 'string' && details.referrer.startsWith(`${appOrigin}/`);
}

/** 预检时记下页面想带的方法和请求头，响应时原样允许 */
function rememberRequest(details) {
  const headers = lower(details.requestHeaders);
  return {
    method: first(headers['access-control-request-method']) || '',
    headers: first(headers['access-control-request-headers']) || '',
  };
}

/**
 * 给响应补上 CORS 头。去掉服务端自带的 access-control-* 头，避免和补的冲突（比如重复的 Allow-Origin）。
 * 预检请求如果服务端回了 4xx（很多服务不处理 OPTIONS），改成 204。
 */
function withCors(details, appOrigin, requested = { method: '', headers: '' }) {
  const responseHeaders = {};
  for (const [key, value] of Object.entries(details.responseHeaders || {})) {
    if (!key.toLowerCase().startsWith('access-control-')) responseHeaders[key] = value;
  }
  responseHeaders['Access-Control-Allow-Origin'] = [appOrigin];
  responseHeaders['Access-Control-Allow-Methods'] = [requested.method || 'GET, POST, PUT, DELETE, OPTIONS'];
  // Authorization 不在通配符 * 的范围内，必须照实列出页面请求的头
  responseHeaders['Access-Control-Allow-Headers'] = [requested.headers || 'Content-Type, Authorization'];
  responseHeaders['Access-Control-Allow-Private-Network'] = ['true'];
  responseHeaders['Access-Control-Expose-Headers'] = ['*'];
  responseHeaders['Access-Control-Max-Age'] = ['600'];

  const result = { responseHeaders };
  const status = Number((details.statusLine || '').split(' ')[1]) || details.statusCode || 0;
  if (details.method === 'OPTIONS' && (status < 200 || status >= 300)) result.statusLine = 'HTTP/1.1 204 No Content';
  return result;
}

/** 装到 session 上。返回卸载函数（测试用） */
function installCors(session, appOrigin) {
  const pending = new Map();
  session.webRequest.onBeforeSendHeaders((details, callback) => {
    if (isFromApp(details, appOrigin)) pending.set(details.id, rememberRequest(details));
    callback({ requestHeaders: details.requestHeaders });
  });
  session.webRequest.onHeadersReceived((details, callback) => {
    const requested = pending.get(details.id);
    if (!requested) return callback({});
    pending.delete(details.id);
    callback(withCors(details, appOrigin, requested));
  });
  session.webRequest.onErrorOccurred((details) => pending.delete(details.id));
}

module.exports = { installCors, withCors, isFromApp, rememberRequest };
