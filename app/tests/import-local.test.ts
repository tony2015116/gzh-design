import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const domino = require('@mixmark-io/domino');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createImageStore, checkName } = require('../desktop/images-store.cjs');
import { composeArticle, extractWechatArticle, imageFileName, mapImageDests, remoteImagesIn, storeImages, wechatPublishedTime } from '../src/features/import/importFromUrl';
import { isLocalImage, localImageName, localImagesIn, resolveLocalImages } from '../src/features/images/localImages';
import { uploadLocalImages } from '../src/features/images/uploadEmbedded';
import { runPublishChecks } from '../src/features/publish/publishChecks';
import { buildBackup, parseBackup, planImport, referencedImageNames } from '../src/features/backup/backup';

const page = (body: string, head = '') => `<html><body><h1 id="activity-name"> 捷报频传！贵港小学 </h1>
<span id="js_author_name">张老师</span><a id="js_name">贵港教育</a>${head}
<div id="js_content" style="visibility:hidden">${body}</div></body></html>`;
const convert = (body: string, head = '') => {
  const html = page(body, head);
  return extractWechatArticle(domino.createDocument(html), 'https://mp.weixin.qq.com/s/x', html).markdown;
};

/* ---------------- 公众号正文转换 ---------------- */

test('credit line carries account, author and publish date', () => {
  const md = convert('<p>正文</p>', `<script>var oriCreateTime = '1733800000';</script>`);
  assert.ok(md.startsWith('# 捷报频传！贵港小学\n\n> 来源：[mp.weixin.qq.com](https://mp.weixin.qq.com/s/x) · 张老师 · 贵港教育 · 2024-12-10\n\n正文'));
  assert.equal(wechatPublishedTime('var ct = "1733800000";'), '2024-12-10T03:06:40.000Z');
  assert.equal(composeArticle({ title: '', url: 'https://www.a.com/p' }, '正文'), '> 来源：[a.com](https://www.a.com/p)\n\n正文\n');
});

test('bold written as span font-weight survives, and split runs merge', () => {
  const md = convert('<p><span style="font-weight:700">加粗A</span><span style="font-weight: bold">加粗B</span>普通</p><section style="text-align:center"><span style="font-weight:600;color:#c00">一、比赛成绩</span></section>');
  assert.match(md, /\*\*加粗A加粗B\*\*普通/);
  assert.match(md, /\n\n\*\*一、比赛成绩\*\*\n$/);
});

test('a filled box becomes an InfoCard, a left bar becomes a quote', () => {
  const md = convert(`
    <section style="background-color:#f5f5f5;padding:12px"><p><span style="font-weight:bold">温馨提示</span></p><p>这是一个色块里的</p><p>提示内容。</p></section>
    <section style="border-left:4px solid #c00;padding-left:8px"><p>这是一段左边有竖线的引用文字。</p><p>第二段。</p></section>
    <section style="border-left-width:.25em;border-left-style:solid"><p>用 em 写的竖线也算引用。</p></section>
    <section style="background-color:#ffffff"><p>白底不算卡片，照常是段落。</p></section>`);
  assert.match(md, /<InfoCard title="温馨提示">\n这是一个色块里的提示内容。\n<\/InfoCard>/);
  assert.match(md, /> 这是一段左边有竖线的引用文字。\n>\n> 第二段。/);
  assert.match(md, /> 用 em 写的竖线也算引用。/);
  assert.match(md, /\n\n白底不算卡片，照常是段落。\n$/);
});

test('hidden fragments, scripts and voice cards stay out', () => {
  const md = convert('<p style="display:none">隐藏的文字</p><p>看得见</p><mpvoice name="录音"></mpvoice><script>alert(1)</script>');
  assert.ok(!/隐藏|录音|alert/.test(md));
  assert.match(md, /看得见/);
});

test('regular tables become Markdown tables; merged cells fall back to text', () => {
  const md = convert(`<table><tr><td>项目</td><td>成绩</td></tr><tr><td>跳绳</td><td>第一名</td></tr></table>
    <table><tr><td colspan="2">合并的表头</td></tr><tr><td>a</td><td>b</td></tr></table>`);
  assert.match(md, /\| 项目 \| 成绩 \|\n\| --- \| --- \|\n\| 跳绳 \| 第一名 \|/);
  assert.match(md, /合并的表头\n\na b/);
});

test('reference markers stay readable and the reference list becomes a list', () => {
  const md = convert(`<p>正文引用了文献<sup>[1]</sup>。</p><h3>参考资料</h3>
    <section style="display:flex"><span>[1]</span><span><strong>来源：</strong><em>https://example.com/a</em></span></section>
    <section style="display:flex"><span>[2]</span><span>另一个来源</span></section>`);
  assert.match(md, /正文引用了文献\[1\]。/);
  assert.ok(!md.includes('\\['), '不转义成 \\[1\\]');
  assert.match(md, /### 参考资料\n\n- \[1\] \*\*来源：\*\* https:\/\/example\.com\/a\n- \[2\] 另一个来源/);
});

test('code blocks keep one line per <code>; images use data-src', () => {
  const md = convert('<pre><code>npm run build</code><code>npm test</code></pre><p><img data-src="https://mmbiz.qpic.cn/x/640?wx_fmt=jpeg" src="data:image/gif;base64,AAAA" alt="图[1]"></p>');
  assert.match(md, /```\nnpm run build\nnpm test\n```/);
  assert.match(md, /!\[图1\]\(https:\/\/mmbiz\.qpic\.cn\/x\/640\?wx_fmt=jpeg\)/);
});

/* ---------------- 图片地址与文件名 ---------------- */

test('image destinations with parentheses are found and replaced whole', () => {
  const md = '![a](https://w.org/File_(1).png "标题")\n\n![b](images/x.jpg)\n\n![c](https://w.org/c.png)';
  assert.deepEqual(remoteImagesIn(md), ['https://w.org/File_(1).png', 'https://w.org/c.png']);
  assert.equal(mapImageDests(md, (d) => (d.startsWith('https://w.org/File') ? 'images/f.png' : null)), '![a](images/f.png "标题")\n\n![b](images/x.jpg)\n\n![c](https://w.org/c.png)');
});

test('image files are named after the article and never collide', () => {
  const taken = new Set(['捷报频传贵港小学-1.jpg']);
  assert.equal(imageFileName('捷报频传！贵港小学', 1, 'image/jpeg', taken), '捷报频传贵港小学-1-2.jpg');
  assert.equal(imageFileName('捷报频传！贵港小学', 2, 'image/png', taken), '捷报频传贵港小学-2.png');
  assert.equal(imageFileName('A (very) long English title about things', 3, 'image/webp', new Set()), 'A-very-long-English-3.webp');
  assert.equal(imageFileName('???', 1, 'image/gif', new Set()), 'web-1.gif');
});

test('storeImages saves each image once, 3 at a time, and keeps failures as links', async () => {
  const md = '![a](https://x/a.png)\n\n![b](https://x/b.png)\n\n![a2](https://x/a.png)\n\n![big](https://x/big.png)\n\n![l](images/old.jpg)';
  let running = 0;
  let peak = 0;
  const progress: string[] = [];
  const result = await storeImages(md, {
    download: async (url) => {
      running++; peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      if (url.endsWith('b.png')) throw new Error('防盗链');
      return new Blob([url.endsWith('big.png') ? new Uint8Array(13 * 1024 * 1024) : new Uint8Array([1])], { type: 'image/png' });
    },
    store: async (_blob, index) => `images/t-${index}.png`,
    onProgress: (done, total) => progress.push(`${done}/${total}`),
  });
  assert.equal(result.markdown, '![a](images/t-1.png)\n\n![b](https://x/b.png)\n\n![a2](images/t-1.png)\n\n![big](https://x/big.png)\n\n![l](images/old.jpg)');
  assert.equal(result.saved, 1);
  assert.equal(result.missed, 2);
  assert.equal(result.firstError, '防盗链');
  assert.ok(peak <= 3);
  assert.equal(progress.at(-1), '3/3');
});

test('more than the per-article limit stay as links', async () => {
  const md = Array.from({ length: 5 }, (_, i) => `![${i}](https://x/${i}.png)`).join('\n\n');
  const result = await storeImages(md, { download: async () => new Blob([new Uint8Array([1])]), store: async (_b, i) => `images/${i}.png`, limit: 3 });
  assert.equal(result.saved, 3);
  assert.equal(result.missed, 2);
  assert.match(result.markdown, /!\[4\]\(https:\/\/x\/4\.png\)/);
});

/* ---------------- 本机 images/ 地址 ---------------- */

test('images/ references are recognised wherever they appear', () => {
  assert.equal(localImageName('images/捷报-1.jpg'), '捷报-1.jpg');
  assert.equal(localImageName('./images/a%20b.png'), 'a b.png');
  assert.equal(localImageName('images/sub/a.png'), null);
  assert.equal(localImageName('https://x/images/a.png'), null);
  assert.ok(isLocalImage('images/a.png'));
  const md = '![a](images/a.png)\n<AuthorCard avatar="images/me.jpg">\n</AuthorCard>\n![x](https://cdn/images/b.png)\nimages/not-a-ref.png';
  assert.deepEqual(localImagesIn(md), ['images/a.png', 'images/me.jpg']);
  assert.equal(resolveLocalImages(md), md, '没读到的保持原样');
});

test('publish checks treat images/ as a warning, not as an unreachable local path', () => {
  const report = runPublishChecks('# t\n\n![a](images/a.png)\n\n![b](./c.png)', { title: 't' });
  const ids = report.issues.map((issue) => issue.id);
  assert.ok(ids.includes('image-workspace'));
  assert.equal(report.issues.find((issue) => issue.id === 'image-local')?.title, '1 张图片是本机地址');
});

test('local images can be pushed to PicGo; the file stays where it is', async () => {
  const md = '![a](images/a.png)\n\n![a again](images/a.png)\n\n![b](images/b.png)\n\n![c](https://x/c.png)';
  const read: string[] = [];
  const result = await uploadLocalImages(md, isLocalImage, async (src) => { read.push(src); if (src.endsWith('b.png')) throw new Error('找不到'); return new Blob([src]); }, async () => 'https://picgo.example/a.png');
  assert.deepEqual(read, ['images/a.png', 'images/b.png']);
  assert.equal(result.uploaded, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.markdown, '![a](<https://picgo.example/a.png>)\n\n![a again](<https://picgo.example/a.png>)\n\n![b](images/b.png)\n\n![c](https://x/c.png)');
});

/* ---------------- 备份 ---------------- */

test('backups carry the images/ files that articles use, and restore them', () => {
  const articles = [{ id: 'a', title: 't', titleLocked: false, markdown: '![x](images/a.png)\n![y](https://x/y.png)', meta: {}, createdAt: 1, updatedAt: 2 }];
  const versions = [{ id: 'v', articleId: 'a', markdown: '![old](images/old.png)', label: '', savedAt: 1, chars: 1 }];
  assert.deepEqual(referencedImageNames(articles, versions).sort(), ['a.png', 'old.png']);
  const backup = buildBackup({ articles, versions, storage: {}, images: { 'a.png': 'AQID' } }, { includeSecrets: false });
  const parsed = parseBackup(JSON.stringify({ ...backup, images: { ...backup.images, '../evil.png': 'AQID', 'bad.png': '<script>' } }));
  assert.deepEqual(parsed.images, { 'a.png': 'AQID' }, '只收合法的文件名和 base64');
  const plan = planImport(parsed, { articles: [], storage: {} }, 'merge');
  assert.deepEqual(plan.images, { 'a.png': 'AQID' });
  assert.equal(plan.summary.images, 1);
  assert.equal(parseBackup(JSON.stringify(buildBackup({ articles: [], versions: [], storage: {} }, { includeSecrets: false }))).images, undefined);
});

/* ---------------- 桌面端的 images/ 文件夹（Electron 版） ---------------- */

test('the image store writes, de-duplicates, reads and lists inside one folder', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'luobo-images-'));
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const store = createImageStore({ fs: require('node:fs'), path: require('node:path'), dataDir });
    assert.deepEqual(store.info(), { dir: join(dataDir, 'images'), custom: false });
    assert.deepEqual(store.list(), []);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    assert.equal(store.write('捷报-1.png', png), '捷报-1.png');
    assert.equal(store.write('捷报-1.png', png), '捷报-1-2.png');
    assert.deepEqual(store.list().sort(), ['捷报-1-2.png', '捷报-1.png']);
    const read = store.read('捷报-1.png');
    assert.equal(read.mime, 'image/png');
    assert.deepEqual([...read.bytes], [...png]);
    assert.throws(() => store.read('nope.png'), /找不到/);
    for (const bad of ['../a.png', 'a/b.png', '.x.png', 'a.exe', '']) assert.throws(() => checkName(bad), /不合法/);
    const other = join(dataDir, 'elsewhere');
    assert.deepEqual(store.setDir(other), { dir: other, custom: true });
    assert.equal(store.write('b.jpg', png), 'b.jpg');
    assert.deepEqual([...readFileSync(join(other, 'b.jpg'))], [...png]);
    assert.deepEqual(store.resetDir(), { dir: join(dataDir, 'images'), custom: false });
    assert.throws(() => store.setDir('relative/path'), /文件夹/);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
