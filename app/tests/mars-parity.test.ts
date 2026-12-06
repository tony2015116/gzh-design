import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownToJSON } from '../src/core/parser';
import { fingerprint } from '../src/core/blockIdentity';
import { toWechatCompatibleHtml } from '../src/core/wechatCompat';
import { buildAnchorPairs, interpolate } from '../src/features/layout/scrollSync';
import { canUseOriginal, encodingLadder, fitWithin, MAX_IMAGE_BYTES } from '../src/services/imagePrepare';
import { normalizeStyleQuotes, prepareDraftContent, stripPreviewAttributes, unwrapUnsupportedLinks } from '../src/services/draftContent';
import { isWechatCdn, needsInline } from '../src/services/remoteImages';

const ARTICLE = '# 标题\n\n第一段。\n\n![图](https://img.example/a.png)\n\n## 小节\n\n第二段。\n\n第一段。';

// —— 稳定 id ——

test('block ids are deterministic across parses', () => {
  const a = parseMarkdownToJSON(ARTICLE).map((block) => block.id);
  const b = parseMarkdownToJSON(ARTICLE).map((block) => block.id);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, a.length, '相同内容的段落也不能撞 key');
});

test('editing one block only changes that block id; inserting lines above keeps the rest', () => {
  const before = parseMarkdownToJSON(ARTICLE).map((block) => block.id);
  const edited = parseMarkdownToJSON(ARTICLE.replace('第二段。', '第二段，改过了。')).map((block) => block.id);
  const changed = before.filter((id, index) => id !== edited[index]);
  assert.equal(changed.length, 1);

  const shifted = parseMarkdownToJSON(`前言一行\n\n${ARTICLE}`).map((block) => block.id);
  assert.deepEqual(shifted.slice(1), before, '前面插一段，后面的块 id 不变');
});

test('blocks carry their 0-based source line', () => {
  const blocks = parseMarkdownToJSON(ARTICLE);
  const lines = ARTICLE.split('\n');
  blocks.forEach((block) => {
    assert.equal(typeof block.line, 'number');
    assert.ok(lines[block.line!].trim().length > 0, `第 ${block.line} 行应是块的开头`);
  });
  assert.equal(blocks.find((block) => block.type === 'image')?.line, 4);
  assert.equal(blocks.find((block) => block.type === 'subtitle')?.line, 6);
});

test('fingerprint samples huge strings instead of scanning them', () => {
  const big = 'A'.repeat(3_000_000);
  assert.equal(fingerprint(big), fingerprint(big));
  assert.notEqual(fingerprint(big), fingerprint(`${big}B`));
});

// —— 复制时去掉滚动锚点 ——

test('template anchors and style blocks leave nothing behind in WeChat HTML', () => {
  const html = '<section><template data-line="3"></template><p style="color: red">正文</p><style>p{}</style></section>';
  const out = toWechatCompatibleHtml(html);
  assert.ok(!/template/i.test(out));
  assert.ok(!/style>/i.test(out), '不能漏出孤立的 </style>');
  assert.ok(out.includes('正文'));
});

// —— 滚动同步 ——

test('anchor table maps source lines to preview pixels and lands both ends exactly', () => {
  const pairs = buildAnchorPairs([[0, 0], [10, 400], [20, 900]], 30, 2000);
  assert.deepEqual(pairs[0], [0, 0]);
  assert.deepEqual(pairs[pairs.length - 1], [30, 2000]);
  assert.equal(interpolate(pairs, 10, 0), 400);
  assert.equal(interpolate(pairs, 15, 0), 650, '两个锚点之间按行插值');
  assert.equal(interpolate(pairs, 650, 1), 15);
  assert.equal(interpolate(pairs, 30, 0), 2000);
});

test('out-of-order or out-of-range anchors are dropped', () => {
  const pairs = buildAnchorPairs([[5, 500], [3, 400], [8, 300], [12, 9000]], 20, 1000);
  for (let i = 1; i < pairs.length; i++) {
    assert.ok(pairs[i][0] > pairs[i - 1][0] && pairs[i][1] > pairs[i - 1][1]);
  }
  assert.deepEqual(pairs.at(-1), [20, 1000]);
});

// —— 图片处理 ——

test('images within budget are used untouched', () => {
  assert.ok(canUseOriginal({ width: 1200, height: 800, bytes: 300_000, mime: 'image/png' }));
  assert.ok(!canUseOriginal({ width: 4000, height: 3000, bytes: 300_000, mime: 'image/jpeg' }));
  assert.ok(!canUseOriginal({ width: 800, height: 600, bytes: MAX_IMAGE_BYTES + 1, mime: 'image/jpeg' }));
  assert.ok(!canUseOriginal({ width: 300, height: 300, bytes: 20_000, mime: 'image/gif' }));
});

test('downscaling keeps aspect ratio and the long edge cap', () => {
  assert.deepEqual(fitWithin(4000, 2000), { width: 1920, height: 960 });
  assert.deepEqual(fitWithin(1000, 3000), { width: 640, height: 1920 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
});

test('PNG tries to stay PNG before falling back to JPEG', () => {
  assert.equal(encodingLadder('image/png')[0].type, 'image/png');
  assert.equal(encodingLadder('image/jpeg')[0].type, 'image/jpeg');
});

// —— 外链图 ——

test('only non-WeChat http(s) images are inlined', () => {
  assert.ok(isWechatCdn('https://mmbiz.qpic.cn/mmbiz_png/abc/640'));
  assert.ok(!needsInline('https://mmbiz.qpic.cn/mmbiz_png/abc/640'));
  assert.ok(needsInline('https://img.example/a.png'));
  assert.ok(!needsInline('data:image/png;base64,AAAA'));
  assert.ok(!needsInline(null));
});

// —— 草稿正文清洗 ——

test('draft content: style quotes, anchor links and preview attributes', () => {
  assert.equal(
    normalizeStyleQuotes(`<p style="font-family: 'PingFang SC', serif">它's</p>`),
    `<p style="font-family: &#39;PingFang SC&#39;, serif">它's</p>`,
  );
  assert.equal(unwrapUnsupportedLinks('<p>见<a href="#note-1" style="x">注释</a>和<a href="https://mp.weixin.qq.com/s/x">文章</a></p>'),
    '<p>见注释和<a href="https://mp.weixin.qq.com/s/x">文章</a></p>');
  assert.equal(stripPreviewAttributes('<template data-line="1"></template><p data-line="2" data-tip>写着 data-x 的正文</p>'),
    '<p>写着 data-x 的正文</p>');
  const prepared = prepareDraftContent('<p>中文</p>');
  assert.equal(prepared.chars, 9);
  assert.equal(prepared.bytes, 13);
});
