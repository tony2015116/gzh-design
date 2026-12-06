import test from 'node:test';
import assert from 'node:assert/strict';
// turndown 在 Node 里自带的 DOM 实现，用来模拟浏览器的 DOMParser
// eslint-disable-next-line @typescript-eslint/no-require-imports
const domino = require('@mixmark-io/domino');
import { extractWechatArticle, isWechatArticle, normalizeUrl, parseReaderResponse, rehostImages, tidyMarkdown } from '../src/features/import/importFromUrl';

const doc = (html: string): Document => domino.createDocument(html);

const WECHAT = `<html><head><title>标题</title><meta property="og:title" content="备用标题"></head><body>
<h1 id="activity-name">
  三个让排版更好看的习惯
</h1>
<a id="js_name">萝卜写作</a>
<div id="js_content" style="visibility:hidden">
  <section><h2>一、留白</h2><p>段落<strong>重点</strong>内容。</p><p><strong>\u200b</strong></p></section>
  <p><img data-src="https://mmbiz.qpic.cn/a/640?wx_fmt=png" src="data:image/gif;base64,AAAA" alt="示意图"></p>
  <ul><li>第一点</li><li>第二点</li></ul>
  <mpvoice name="录音"></mpvoice><script>alert(1)</script>
  <pre><code>npm run build</code></pre>
</div></body></html>`;

test('a WeChat article becomes clean Markdown with real image URLs', () => {
  const article = extractWechatArticle(doc(WECHAT), 'https://mp.weixin.qq.com/s/abc');
  assert.equal(article.title, '三个让排版更好看的习惯');
  assert.equal(article.via, 'wechat');
  const md = article.markdown;
  assert.ok(md.startsWith('# 三个让排版更好看的习惯\n\n> 来源：萝卜写作\n\n'));
  assert.match(md, /## 一、留白/);
  assert.match(md, /段落\*\*重点\*\*内容。/);
  assert.match(md, /!\[示意图\]\(https:\/\/mmbiz\.qpic\.cn\/a\/640\?wx_fmt=png\)/, '用 data-src，不用占位的 src');
  assert.match(md, /- 第一点\n- 第二点/);
  assert.match(md, /```\nnpm run build\n```/);
  assert.ok(!md.includes('****'), '空加粗不留 ****');
  assert.ok(!/alert|录音/.test(md));
  assert.ok(!/\n{3,}/.test(md));
});

test('verification pages and missing bodies give actionable errors', () => {
  assert.throws(() => extractWechatArticle(doc('<html><head><title>环境异常</title></head><body>完成验证后即可继续访问</body></html>'), 'u'), /环境异常/);
  assert.throws(() => extractWechatArticle(doc('<html><body><p>已删除</p></body></html>'), 'u'), /没有找到正文/);
});

test('URLs are normalized and WeChat articles recognized', () => {
  assert.equal(normalizeUrl(' mp.weixin.qq.com/s/abc '), 'https://mp.weixin.qq.com/s/abc');
  assert.throws(() => normalizeUrl('ftp://x/y'), /http/);
  assert.throws(() => normalizeUrl(''), /网址/);
  assert.ok(isWechatArticle('https://mp.weixin.qq.com/s/abc'));
  assert.ok(isWechatArticle('https://mp.weixin.qq.com/s?__biz=x'));
  assert.ok(!isWechatArticle('https://mp.weixin.qq.com/cgi-bin/home'));
  assert.ok(!isWechatArticle('https://example.com/s/abc'));
});

test('reader responses get a title heading unless they already start with one', () => {
  const plain = parseReaderResponse({ code: 200, data: { title: '博客标题', content: '正文\n\n\n\n第二段', url: 'https://b.example/p' } }, 'x');
  assert.equal(plain.markdown, '# 博客标题\n\n正文\n\n第二段\n');
  assert.equal(plain.url, 'https://b.example/p');
  const headed = parseReaderResponse({ data: { title: 't', content: '# 自带标题\n\n正文' } }, 'x');
  assert.ok(headed.markdown.startsWith('# 自带标题'));
  assert.throws(() => parseReaderResponse({ data: { content: '' }, readableMessage: '需要登录' }, 'x'), /需要登录/);
});

test('images are re-hosted once each; failures keep their original address', async () => {
  const md = '# t\n\n![a](https://x/a.png)\n\n![b](https://x/b.png)\n\n![a again](https://x/a.png)\n\n![local](./c.png)';
  const downloads: string[] = [];
  const result = await rehostImages(md, {
    download: async (url) => { downloads.push(url); if (url.endsWith('b.png')) throw new Error('防盗链'); return new Blob([url]); },
    upload: async () => 'https://picgo.example/new.png',
  });
  assert.deepEqual(downloads, ['https://x/a.png', 'https://x/b.png']);
  assert.equal(result.uploaded, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.firstError, '防盗链');
  assert.equal(result.markdown, '# t\n\n![a](<https://picgo.example/new.png>)\n\n![b](https://x/b.png)\n\n![a again](<https://picgo.example/new.png>)\n\n![local](./c.png)');
});

test('tidyMarkdown removes zero-width characters and extra blank lines', () => {
  assert.equal(tidyMarkdown('a\u200b\u00a0b  \n\n\n\nc'), 'a b\n\nc');
});
