import test from 'node:test';
import assert from 'node:assert/strict';
import { countChars, imageSources, runPublishChecks } from '../src/features/publish/publishChecks';
import { defaultMarkdown } from '../src/views/workbench/defaultMarkdown';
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

const syntaxIssues = (markdown: string) => runPublishChecks(markdown, { title: 't', linkFootnotes: true }).issues.filter((issue) => issue.id.startsWith('syntax-'));
const syntaxIds = (markdown: string) => syntaxIssues(markdown).map((issue) => issue.id.replace('syntax-', '')).sort();

test('syntax that would show up as raw text blocks the "可以发布" state', () => {
  const markdown = '# 测试\n\n公式 $E=mc^2$ 与 ==高亮==，脚注[^1]。\n\n$$\\int_0^1 x dx$$\n\n```mermaid\ngraph TD; A-->B\n```\n\n- [ ] 待办\n- [x] 完成\n\n[^1]: 说明';
  const issues = syntaxIssues(markdown);
  const byId = Object.fromEntries(issues.map((issue) => [issue.id.replace('syntax-', ''), issue]));
  assert.deepEqual(Object.keys(byId).sort(), ['diagram', 'footnote', 'highlight', 'math', 'task-list']);
  assert.ok(issues.every((issue) => issue.level === 'warning'));
  assert.deepEqual([byId.math.line, byId.highlight.line, byId.footnote.line, byId.diagram.line, byId['task-list'].line], [3, 3, 3, 7, 11]);
  assert.match(byId.math.title, /^2 处/);
  assert.match(byId.footnote.title, /^1 处/);
  assert.match(byId['task-list'].title, /^2 条/);
});

test('every reported syntax really is left as raw text by the parser', () => {
  const cases: Array<[id: string, markdown: string, raw: string]> = [
    ['math', '$a^2$', '$a^2$'],
    ['highlight', '==亮==', '==亮=='],
    ['task-list', '- [ ] 待办', '[ ]'],
    ['alert', '> [!NOTE]\n> 内容', '[!NOTE]'],
    ['wiki-link', '见 [[另一篇]]', '[[另一篇]]'],
    ['toc', '[TOC]', '[TOC]'],
    ['container', '::: tip\n内容\n:::', '::: tip'],
    ['front-matter', '---\ntitle: 前言\n---\n\n正文', 'title: 前言'],
  ];
  for (const [id, markdown, raw] of cases) {
    assert.deepEqual(syntaxIds(markdown), [id], markdown);
    assert.ok(JSON.stringify(renderAll(markdown, true)).includes(raw), `${id} 现在能渲染了，检查规则该删掉`);
  }
});

test('more ways to write formulas, and syntax inside quotes, tables and cards', () => {
  for (const markdown of ['$x$', '$$\na+b\n$$', '```math\nx\n```', '行内\\(a^2\\)公式', '$\\text{速度}$']) assert.deepEqual(syntaxIds(markdown), ['math'], markdown);
  assert.deepEqual(syntaxIds('> - [ ] 待办\n> ```mermaid\n> a\n> ```'), ['diagram', 'task-list']);
  assert.deepEqual(syntaxIds('| a |\n|---|\n| ==亮== |'), ['highlight']);
  assert.deepEqual(syntaxIds('<InfoCard title="卡">\n==亮==\n</InfoCard>'), ['highlight']);
});

test('ordinary text and code are not mistaken for unsupported syntax', () => {
  for (const markdown of [
    '从 $5 涨到 $10，再到 $20。', '$5-$10 一份，US$5 和 HK$8', '变量 $HOME/$PATH',
    '判断 a==b==c，或者 a == b', '用 `==高亮==`、`$x^2$`、`[^1]` 和 ``- [ ]``', '\\$a^2\\$ 和 \\==不是\\==',
    '[查询](https://example.com/?a==b==&c=$d=1$)', 'https://example.com/?q==abc==', '参考 [[1]](https://mp.weixin.qq.com/s/x) 和 [[2]]',
    '标题\n===\n\n---\n\n正文', '---\n\n正文: 一\n\n---', '![图](https://x/a.png) [链接](https://mp.weixin.qq.com/s/x)',
    '```md\n==亮== $x^2$\n- [ ] 待办\n```', '````md\n```mermaid\na\n```\n$x^2$\n````', '> ```\n> $x^2$\n> ```',
    '转义 \\(注\\) 括号',
  ]) assert.deepEqual(syntaxIds(markdown), [], markdown);
});

test('the built-in demo article stays clean', () => {
  assert.deepEqual(syntaxIds(defaultMarkdown), []);
});
