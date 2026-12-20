import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseMarkdownToJSON, type ListLine } from '../src/core/parser';
import { DEFAULT_THEME } from '../src/core/theme';
import { LAYOUT_STYLES } from '../src/core/style';
import { ListComponent } from '../src/components/typesetter/List';
import { Preview } from '../src/components/preview/Preview';

const parse = (source: string) => parseMarkdownToJSON(source, DEFAULT_THEME, LAYOUT_STYLES.minimalist);
const lines = (source: string): ListLine[] => {
  const blocks = parse(source);
  assert.equal(blocks.length, 1, `应只有一个块，实际：${blocks.map((block) => block.type).join(', ')}`);
  assert.equal(blocks[0].type, 'list');
  return JSON.parse(blocks[0].content);
};
const brief = (items: ListLine[]) => items.map(({ html, depth, index }) => `${depth}:${index}:${html}`);

test('嵌套无序列表保留层级，外层后续项不会变成段落', () => {
  assert.deepEqual(brief(lines('- A\n  - A1\n  - A2\n- B')), ['0:1:A', '1:1:A1', '1:2:A2', '0:2:B']);
});

test('有序列表尊重起始编号，子列表单独编号', () => {
  const items = lines('3. three\n4. four\n   1. sub\n   2. sub2\n5. five');
  assert.deepEqual(brief(items), ['0:3:three', '0:4:four', '1:1:sub', '1:2:sub2', '0:5:five']);
  assert.ok(items.every((item) => item.ordered));
});

test('有序、无序混合嵌套各自记类型', () => {
  const items = lines('1. 步骤\n   - 要点\n2. 下一步');
  assert.deepEqual(items.map((item) => [item.depth, item.ordered]), [[0, true], [1, false], [0, true]]);
});

test('同一列表项里的多段文字合成一项', () => {
  assert.deepEqual(brief(lines('- 第一段\n\n  第二段\n- B')), ['0:1:第一段<br/>第二段', '0:2:B']);
});

test('列表项里的代码块不丢', () => {
  const [item] = lines('- 看代码：\n\n  ```js\n  const a = 1;\n  ```');
  assert.match(item.html, /看代码/);
  assert.match(item.html, /const a = 1;/);
  assert.doesNotMatch(item.html, /<section|<div/);
});

test('引用里的列表、代码、嵌套引用都保留', () => {
  const blocks = parse('> 引言\n> - 点一\n> - 点二\n>\n> ```js\n> const a = 1;\n> ```\n>\n> > 嵌套引用');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'quote');
  const html = String(blocks[0].content);
  assert.match(html, /^引言<br\/>/);
  assert.match(html, /•<\/span>点一<br\/>.*•<\/span>点二/);
  assert.match(html, /const a = 1;/);
  assert.match(html, /border-left: 3px solid[^"]*">嵌套引用<\/span>/);
});

test('普通多段引用和以前一样用 <br/> 分行', () => {
  const [quote] = parse('> 第一行\n>\n> 第二行');
  assert.equal(quote.content, '第一行<br/>第二行');
});

test('原生 HTML 块过滤后保留，不再整段消失', () => {
  const blocks = parse('<p style="color: red; display: flex">原生HTML</p>\n\n正文');
  assert.deepEqual(blocks.map((block) => block.type), ['html', 'paragraph']);
  assert.match(String(blocks[0].content), /原生HTML/);
  assert.match(String(blocks[0].content), /color: ?red/);
  assert.doesNotMatch(String(blocks[0].content), /display/);
});

test('HTML 注释、被过滤成空的块不产生空块', () => {
  assert.deepEqual(parse('<!-- 备注 -->\n\n<script>alert(1)</script>\n\n正文').map((block) => block.type), ['paragraph']);
});

test('列表组件按层级缩进并显示真实编号', () => {
  const items = lines('3. three\n   - sub\n4. four');
  for (const layout of Object.values(LAYOUT_STYLES)) {
    const html = renderToStaticMarkup(React.createElement(ListComponent, { items, ordered: true, layoutStyle: layout }));
    assert.equal((html.match(/<p /g) || []).length, 3, layout.id);
    assert.doesNotMatch(html, /<(ul|ol|li)[\s>]/, layout.id);
    assert.match(html, layout.id === 'swiss' ? />03</ : />3\.</, layout.id);
    assert.match(html, layout.id === 'swiss' ? />04</ : />4\.</, layout.id);
    assert.match(html, /padding-left:\s*(42|46)px/, `${layout.id} 子项要缩进`);
  }
});

test('列表组件兼容旧的 string[] 写法', () => {
  const html = renderToStaticMarkup(React.createElement(ListComponent, { items: ['甲', '乙'], ordered: true }));
  assert.match(html, />1\.<.*甲.*>2\.<.*乙/);
});

test('预览能渲染原生 HTML 块', () => {
  const html = renderToStaticMarkup(React.createElement(Preview, { markdown: '<p>手写段落</p>' }));
  assert.match(html, /手写段落/);
});
