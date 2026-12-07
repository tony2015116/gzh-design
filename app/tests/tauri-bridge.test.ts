import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldProxy } from '../src/desktop/tauriBridge';

test('only cross-origin http(s) requests are handed to Rust', () => {
  const page = 'tauri://localhost';
  assert.ok(shouldProxy('https://api.openai.com/v1/chat/completions', page));
  assert.ok(shouldProxy('http://127.0.0.1:36677/upload', page), 'PicGo');
  assert.ok(!shouldProxy('/index.html', page), '同源资源');
  assert.ok(!shouldProxy('data:image/png;base64,AAAA', page));
  assert.ok(!shouldProxy('blob:tauri://localhost/123', page));
  assert.ok(!shouldProxy('http://tauri.localhost/assets/a.js', 'http://tauri.localhost'), 'Windows 下的同源');
});

test('Tauri internal hosts are never proxied (Windows IPC goes through fetch)', () => {
  const page = 'http://tauri.localhost';
  assert.ok(!shouldProxy('http://ipc.localhost/plugin%3Ahttp%7Cfetch', page), 'Windows 的 IPC：转交会无限循环');
  assert.ok(!shouldProxy('http://ipc.localhost/wechat_api_base', page));
  assert.ok(!shouldProxy('http://asset.localhost/C%3A/a.png', page));
  assert.ok(shouldProxy('http://localhost:36677/upload', page), 'PicGo 配成 localhost 时照常转交');
  assert.ok(shouldProxy('http://127.0.0.1:36677/upload', page));
});
