import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseMarkdownToJSON, splitHeadingParts } from '../src/core/parser';
import { DEFAULT_THEME } from '../src/core/theme';
import { LAYOUT_STYLES } from '../src/core/style';
import { ListComponent } from '../src/components/typesetter/List';

test('标题分段：普通的 | 照常分，转义、行内代码、空段不分', () => {
  assert.deepEqual(splitHeadingParts('标签 | 标题'), ['标签', '标题']);
  assert.deepEqual(splitHeadingParts('01 | 标题 | KICKER'), ['01', '标题', 'KICKER']);
  assert.deepEqual(splitHeadingParts('A\\|B 对比'), ['A\\|B 对比']);
  assert.deepEqual(splitHeadingParts('用 `a | b` 运算'), ['用 `a | b` 运算']);
  assert.deepEqual(splitHeadingParts('结尾的 |'), ['结尾的 |']);
  const [h3] = parseMarkdownToJSON('### A\\|B 对比', DEFAULT_THEME, LAYOUT_STYLES.minimalist);
  assert.equal(h3.metadata.label, undefined);
  assert.equal(h3.content, 'A|B 对比');
});

test('列表悬挂缩进：符号放进定宽格子，折行与首行文字对齐', () => {
  const items = Array.from({ length: 10 }, (_, index) => ({ html: `第${index + 1}项`, depth: 0, ordered: true, index: index + 1 }));
  for (const layout of Object.values(LAYOUT_STYLES)) {
    const html = renderToStaticMarkup(React.createElement(ListComponent, { items, layoutStyle: layout }));
    const pads = [...html.matchAll(/<p style="[^"]*padding-left:(\d+)px;text-indent:-(\d+)px/g)].map((match) => [match[1], match[2]]);
    assert.equal(pads.length, 10, layout.id);
    // 9 和 10 两项的格子一样宽，文字起点一致
    assert.equal(new Set(pads.map((pad) => pad.join('/'))).size, 1, layout.id);
    assert.equal(pads[0][0], pads[0][1], `${layout.id} 顶层缩进等于格子宽`);
  }
});
