import test from 'node:test';
import assert from 'node:assert/strict';
import { countChars, imageSources, runPublishChecks } from '../src/features/publish/publishChecks';
import { parseMarkdownToJSON } from '../src/core/parser';
import { DEFAULT_THEME } from '../src/core/theme';
import { DEFAULT_LAYOUT_STYLE } from '../src/core/style';

const ids = (markdown: string, meta = {}) => runPublishChecks(markdown, meta).issues.map((issue) => issue.id);

test('a clean article passes', () => {
  const report = runPublishChecks('# 标题\n\n正文一段。\n\n![图](https://img.example/a.png)', { title: '标题', linkFootnotes: true });
  assert.deepEqual(report.issues, []);
  assert.equal(report.stats.images, 1);
  assert.equal(report.stats.minutes, 1);
});

test('length limits follow the WeChat backend', () => {
  const issues = ids('正文', { title: '字'.repeat(65), author: '一二三四五六七八九', digest: '摘'.repeat(121) });
  assert.ok(issues.includes('title-long'));
  assert.ok(issues.includes('author-long'));
  assert.ok(issues.includes('digest-long'));
  assert.ok(!ids('正文', { title: '字'.repeat(64) }).includes('title-long'));
});

test('image problems are found with their line numbers', () => {
  const markdown = '# 标题\n\n![a](data:image/png;base64,AAAA)\n![b](./local.png)\n![c](http://img.example/c.png)';
  const report = runPublishChecks(markdown, { title: '标题' });
  const byId = Object.fromEntries(report.issues.map((issue) => [issue.id, issue]));
  assert.equal(byId['image-local'].level, 'error');
  assert.equal(byId['image-local'].line, 4);
  assert.equal(byId['image-embedded'].line, 3);
  assert.equal(byId['image-http'].level, 'warning');
});

test('external links only warn when footnotes are off; WeChat article links are fine', () => {
  const markdown = '看[这里](https://example.com)和[公众号文章](https://mp.weixin.qq.com/s/x)。';
  assert.ok(ids(markdown, { title: 't' }).includes('links-external'));
  assert.ok(!ids(markdown, { title: 't', linkFootnotes: true }).includes('links-external'));
  assert.equal(runPublishChecks(markdown).stats.externalLinks, 1);
});

test('risky words are tips, ignore code, and count every hit', () => {
  const markdown = '这是全网第一的方法，全网第一。\n\n`最好` 在代码里不算\n\n```\n最好\n```';
  const report = runPublishChecks(markdown, { title: 't' });
  const first = report.issues.find((issue) => issue.id === 'word-全网第一');
  assert.equal(first?.level, 'info');
  assert.match(first!.title, /2 次/);
  assert.ok(!report.issues.some((issue) => issue.id === 'word-最好'));
});

test('character count ignores markdown syntax and image data', () => {
  assert.equal(countChars('## 小标题\n\n**加粗**和[链接](https://example.com/very/long)\n\n![图](data:image/png;base64,AAAA)'), '小标题加粗和链接'.length);
});

test('image sources are collected for the cover picker', () => {
  assert.deepEqual(imageSources('![a](https://x/a.png)\n<img src="https://x/b.png">\n![a](https://x/a.png)'), ['https://x/a.png', 'https://x/b.png']);
});

const renderAll = (markdown: string, linkFootnotes: boolean) => parseMarkdownToJSON(markdown, DEFAULT_THEME, DEFAULT_LAYOUT_STYLE, undefined, { linkFootnotes });

test('external links become numbered footnotes, duplicates share a number', () => {
  const blocks = renderAll('看[研究](https://example.com/a)和[同一个](https://example.com/a)，还有[另一个](https://example.org)。', true);
  const paragraph = String(blocks[0].content);
  assert.ok(!paragraph.includes('<a '));
  assert.equal((paragraph.match(/\[1\]/g) || []).length, 2);
  assert.ok(paragraph.includes('[2]'));
  const footnotes = blocks.at(-1)!;
  assert.equal(footnotes.type, 'footnotes');
  assert.deepEqual(footnotes.content, [{ url: 'https://example.com/a', text: '研究' }, { url: 'https://example.org', text: '另一个' }]);
});

test('WeChat links, bare URLs and footnotes-off keep their original behaviour', () => {
  const blocks = renderAll('[公众号](https://mp.weixin.qq.com/s/x) 和 https://example.com', true);
  const html = String(blocks[0].content);
  assert.match(html, /<a href="https:\/\/mp\.weixin\.qq\.com\/s\/x"/);
  assert.ok(!html.includes('[1]'));
  assert.ok(!blocks.some((block) => block.type === 'footnotes'));
  const off = renderAll('[研究](https://example.com/a)', false);
  assert.match(String(off[0].content), /<a href="https:\/\/example\.com\/a"/);
});

test('bundled demo images are not reported as local files', () => {
  assert.ok(!ids('![示例](/syntax-demo-jade.svg)', { title: 't' }).includes('image-local'));
  assert.ok(ids('![本机](/Users/me/a.png)', { title: 't' }).includes('image-local'));
});
