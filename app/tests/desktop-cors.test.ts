import test from 'node:test';
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { installCors, withCors, isFromApp, rememberRequest } = require('../desktop/cors.cjs');

const ORIGIN = 'luobo://workbench';

test('only requests from the workbench page get CORS headers', () => {
  assert.ok(isFromApp({ requestHeaders: { Origin: ORIGIN } }, ORIGIN));
  assert.ok(isFromApp({ requestHeaders: {}, referrer: `${ORIGIN}/index.html` }, ORIGIN));
  assert.ok(!isFromApp({ requestHeaders: { Origin: 'https://evil.example' } }, ORIGIN));
  assert.ok(!isFromApp({ requestHeaders: {}, referrer: 'luobo://workbench-evil/x' }, ORIGIN));
});

test('preflight echoes the requested method and headers (Authorization is not covered by *)', () => {
  const requested = rememberRequest({ requestHeaders: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  const result = withCors({ method: 'OPTIONS', statusLine: 'HTTP/1.1 405 Method Not Allowed', responseHeaders: { 'access-control-allow-origin': ['*'], Server: ['x'] } }, ORIGIN, requested);
  assert.equal(result.statusLine, 'HTTP/1.1 204 No Content');
  assert.deepEqual(result.responseHeaders['Access-Control-Allow-Origin'], [ORIGIN]);
  assert.deepEqual(result.responseHeaders['Access-Control-Allow-Headers'], ['authorization,content-type']);
  assert.deepEqual(result.responseHeaders['Access-Control-Allow-Methods'], ['POST']);
  assert.equal(result.responseHeaders['access-control-allow-origin'], undefined, '服务端自带的同名头要去掉，避免重复');
  assert.deepEqual(result.responseHeaders.Server, ['x']);
});

test('normal responses keep their status', () => {
  const result = withCors({ method: 'POST', statusLine: 'HTTP/1.1 200 OK', responseHeaders: {} }, ORIGIN);
  assert.equal(result.statusLine, undefined);
  assert.deepEqual(result.responseHeaders['Access-Control-Allow-Private-Network'], ['true']);
});

test('installCors wires request and response hooks by request id', () => {
  const hooks: Record<string, (details: Record<string, unknown>, callback?: (value: unknown) => void) => void> = {};
  const session = { webRequest: {
    onBeforeSendHeaders: (fn: never) => { hooks.before = fn; },
    onHeadersReceived: (fn: never) => { hooks.received = fn; },
    onErrorOccurred: (fn: never) => { hooks.error = fn; },
  } };
  installCors(session, ORIGIN);
  let sent: unknown;
  hooks.before({ id: 1, requestHeaders: { Origin: ORIGIN } }, (value) => { sent = value; });
  assert.deepEqual(sent, { requestHeaders: { Origin: ORIGIN } });
  let received: { responseHeaders?: Record<string, string[]> } = {};
  hooks.received({ id: 1, method: 'GET', statusLine: 'HTTP/1.1 200 OK', responseHeaders: {} }, (value) => { received = value as typeof received; });
  assert.deepEqual(received.responseHeaders?.['Access-Control-Allow-Origin'], [ORIGIN]);
  // 别的页面发出的请求不处理
  hooks.before({ id: 2, requestHeaders: { Origin: 'https://other.example' } }, () => {});
  hooks.received({ id: 2, method: 'GET', responseHeaders: {} }, (value) => { received = value as typeof received; });
  assert.deepEqual(received, {});
});
