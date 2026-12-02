#!/usr/bin/env node
// 调用 OpenAI 兼容的 /images/generations 接口生成一张配图并保存到本地。
// 只依赖 Node.js 18+ 自带的 fetch，不需要 npm install。
//
// 用法：
//   node generate-image.mjs --prompt "画面描述" --out images/01-scene.png [--size 1536x1024] [--model gpt-image-2]
// 环境变量：
//   OPENAI_API_KEY      必填
//   OPENAI_BASE_URL     可选，默认 https://api.openai.com/v1（第三方兼容服务填它们的地址）
//   OPENAI_IMAGE_MODEL  可选，默认 gpt-image-2；--model 参数优先
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const SIZES = ['1024x1024', '1536x1024', '1024x1536', 'auto'];

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`参数 ${key} 缺少取值`);
    args[key.slice(2)] = value;
    i += 1;
  }
  return args;
}

function fail(message) {
  console.error(`[gzh-illustration] ${message}`);
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const prompt = (args.prompt || '').trim();
const out = args.out;
const size = args.size || '1536x1024';
const model = args.model || process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const apiKey = process.env.OPENAI_API_KEY;

if (!prompt) fail('缺少 --prompt');
if (!out) fail('缺少 --out');
if (!SIZES.includes(size)) fail(`--size 只支持 ${SIZES.join(' / ')}`);
if (!apiKey) fail('没有找到环境变量 OPENAI_API_KEY');

const response = await fetch(`${baseUrl}/images/generations`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
  // GPT 图像模型固定返回 base64，且不支持 response_format 参数，所以这里不传
  body: JSON.stringify({ model, prompt, n: 1, size }),
});

const text = await response.text();
let data;
try {
  data = JSON.parse(text);
} catch {
  fail(`接口返回的不是 JSON（HTTP ${response.status}），请检查 OPENAI_BASE_URL。返回内容：${text.slice(0, 160)}`);
}
if (!response.ok) {
  fail(`生图失败（HTTP ${response.status}）：${data?.error?.message || text.slice(0, 200)}`);
}

const image = data?.data?.[0];
let bytes;
if (image?.b64_json) {
  bytes = Buffer.from(image.b64_json, 'base64');
} else if (image?.url) {
  // 部分兼容服务只返回临时链接，链接通常很快过期，这里立即下载
  const download = await fetch(image.url);
  if (!download.ok) fail(`下载生成的图片失败（HTTP ${download.status}）`);
  bytes = Buffer.from(await download.arrayBuffer());
} else {
  fail('接口返回里没有图片数据');
}

const target = resolve(out);
await mkdir(dirname(target), { recursive: true });
await writeFile(target, bytes);
console.log(JSON.stringify({ ok: true, file: target, model, size, bytes: bytes.length }));
