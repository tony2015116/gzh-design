import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toWechatCompatibleHtml, validateWechatHtml, BY_DESIGN_WARNINGS } from '../src/core/wechatCompat';
import { parseMarkdownToJSON } from '../src/core/parser';
import { DEFAULT_THEME } from '../src/core/theme';
import { LAYOUT_STYLES, IMAGE_STYLES } from '../src/core/style';
import { TableComponent } from '../src/components/typesetter/Table';
import { ImageComponent } from '../src/components/typesetter/Image';
import { imageCaption } from '../src/components/typesetter/imageCaption';
import { SummaryCard } from '../src/components/typesetter/SummaryCard';
import { Quote } from '../src/components/typesetter/Quote';
import { CodeBlock } from '../src/components/typesetter/CodeBlock';
import { Preview } from '../src/components/preview/Preview';
import { richPasteToMarkdown } from '../src/features/import/pasteHtml';

const rules = (html: string) => validateWechatHtml(html).map((issue) => issue.rule);

test('属性值里带 > 不会切坏标签', () => {
  const out = toWechatCompatibleHtml('<section><img alt="A > B" src="https://x.test/a.png"><span>文</span></section>');
  assert.match(out, /<img alt="A > B" src="https:\/\/x.test\/a.png">/);
  assert.doesNotMatch(out, /src="https:\/\/x.test\/a.png"><\/span>/);
  assert.equal((out.match(/<span leaf="">/g) || []).length, 1);
  assert.deepEqual(rules(out), []);
});

test('单引号属性里带 > 也不会切坏', () => {
  const out = toWechatCompatibleHtml("<p title='1 > 0'>文字</p>");
  assert.equal(out, `<p><span leaf="">文字</span></p>`);
});

test('校验器能识别不支持的标签、li 上的 flex、gap、阴影、transform', () => {
  assert.ok(rules('<section><svg></svg></section>').includes('unsupported-tag'));
  assert.ok(rules('<iframe src="x"></iframe>').includes('unsupported-tag'));
  assert.ok(rules('<ul><li style="display: flex"><span leaf="">a</span></li></ul>').includes('flex-list-item'));
  assert.ok(rules('<section style="display:flex; gap: 12px"></section>').includes('flex-gap'));
  assert.ok(rules('<section style="box-shadow: 0 1px 2px red"></section>').includes('box-shadow'));
  assert.ok(rules('<span style="transform: rotate(45deg)"></span>').includes('transform'));
  assert.deepEqual(rules('<section style="letter-spacing: 1px; margin-left: 2px; text-transform: uppercase; row-gap-ish: 0"><span leaf="">ok</span></section>'), []);
  assert.ok(BY_DESIGN_WARNINGS.has('box-shadow') && !BY_DESIGN_WARNINGS.has('flex-list-item'));
});

test('代码块保留行内对齐用的连续空格', () => {
  const [block] = parseMarkdownToJSON('```\nconst  a   =  1;  // 对齐\n\tif (x) {\n```', DEFAULT_THEME, LAYOUT_STYLES.minimalist);
  assert.equal(block.content, 'const&nbsp;&nbsp;a&nbsp;&nbsp;&nbsp;=&nbsp;&nbsp;1;&nbsp;&nbsp;// 对齐<br/>&nbsp;&nbsp;&nbsp;&nbsp;if (x) {');
});

test('代码块不再同时写 break-all 和横向滚动', () => {
  const html = renderToStaticMarkup(React.createElement(CodeBlock, { content: 'a<br/>b' }));
  assert.match(html, /overflow-x:auto/);
  assert.match(html, /white-space:nowrap/);
  assert.doesNotMatch(html, /break-all/);
});

test('表格保留列对齐，并包在可横向滑动的容器里', () => {
  const [block] = parseMarkdownToJSON('| a | b | c |\n|:-:|--:|---|\n| 1 | 2 | 3 |', DEFAULT_THEME, LAYOUT_STYLES.minimalist);
  assert.deepEqual(block.metadata.aligns, ['center', 'right', '']);
  for (const layout of Object.values(LAYOUT_STYLES)) {
    const html = renderToStaticMarkup(React.createElement(TableComponent, { headers: block.metadata.headers, rows: block.content, aligns: block.metadata.aligns, layoutStyle: layout }));
    assert.match(html, /^<section style="overflow-x:auto/, layout.id);
    assert.match(html, /<th style="[^"]*text-align:center/, layout.id);
    assert.match(html, /<td style="[^"]*text-align:right/, layout.id);
  }
  const [plain] = parseMarkdownToJSON('| a |\n|---|\n| 1 |', DEFAULT_THEME, LAYOUT_STYLES.minimalist);
  assert.equal(plain.metadata.aligns, undefined);
});

test('图注：有意义的说明才显示，截图文件名、默认值不显示', () => {
  assert.equal(imageCaption('图 1：转化漏斗'), '图 1：转化漏斗');
  for (const alt of ['', 'image', 'IMG', '图片', 'PixPin_2026-12-18_19-07-43', 'shot.png', 'Pasted image 20241201', '截图']) {
    assert.equal(imageCaption(alt), '', alt);
  }
});

test('所有版式都显示图注', () => {
  for (const layout of Object.values(LAYOUT_STYLES)) {
    const html = renderToStaticMarkup(React.createElement(ImageComponent, { src: 'https://x.test/a.png', alt: '转化漏斗', layoutStyle: layout, imageStyle: IMAGE_STYLES.default }));
    assert.match(html, /转化漏斗<\/p>/, layout.id);
  }
  const bare = renderToStaticMarkup(React.createElement(ImageComponent, { src: 'https://x.test/a.png', alt: 'image', layoutStyle: LAYOUT_STYLES.minimalist }));
  assert.doesNotMatch(bare, /<p/);
});

test('摘要卡不再用 ul/li', () => {
  for (const layout of Object.values(LAYOUT_STYLES)) {
    const html = renderToStaticMarkup(React.createElement(SummaryCard, { title: '要点', content: '', items: ['一', '二'], layoutStyle: layout }));
    assert.doesNotMatch(html, /<(ul|li)[\s>]/, layout.id);
    assert.doesNotMatch(html, /display:flex/, layout.id);
  }
});

test('古典引用的角标用纸色，不写死白色', () => {
  const html = renderToStaticMarkup(React.createElement(Quote, { content: '引文', layoutStyle: LAYOUT_STYLES.classic }));
  assert.match(html, /background:var\(--paper, #FFFFFF\)/);
  assert.doesNotMatch(html, /background:#FFF[;"]/);
  const preview = renderToStaticMarkup(React.createElement(Preview, { markdown: '正文', elementStyle: { paper: '#FAF7F0' } }));
  assert.match(preview, /--paper:#FAF7F0/);
});

test('富文本粘贴：网页内容转成 Markdown', () => {
  const md = richPasteToMarkdown('<h2>小标题</h2><p>一段<strong>重点</strong>和<a href="https://a.test/">链接</a></p><ul><li>甲</li><li>乙</li></ul>', '小标题 一段重点和链接 甲 乙');
  assert.ok(md);
  assert.match(md!, /## 小标题/);
  assert.match(md!, /\*\*重点\*\*/);
  assert.match(md!, /\[链接\]\(https:\/\/a\.test\/\)/);
  assert.match(md!, /^[-*]\s+甲/m);
});

test('富文本粘贴：代码编辑器的 HTML、已经是 Markdown 的内容不转', () => {
  assert.equal(richPasteToMarkdown('<div style="color:#d4d4d4"><span>const a = 1;</span></div>', 'const a = 1;'), null);
  assert.equal(richPasteToMarkdown('<p><strong>加粗</strong></p>', '**加粗**'), null);
  assert.equal(richPasteToMarkdown('<h1>t</h1>', '# t'), null);
  assert.equal(richPasteToMarkdown('', '纯文本'), null);
});
