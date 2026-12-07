import test from 'node:test';
import assert from 'node:assert/strict';
import { applyElementStyle, elementStyleKey, isInkColor, normalizeElementStyle, sectionAt } from '../src/core/elementStyle';
import { STYLE_SCHEMES, findActiveStyleScheme, normalizeStyleSelection, parseImportedStyleSchemes, styleSchemeMatchesSelection } from '../src/core/styleScheme';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const domino = require('@mixmark-io/domino');
import { STUDIO_FIELDS, changedFields, matchField, type StudioValue } from '../src/features/studio/studioFields';

const ARTICLE = `<div id="root">
<template data-el="subtitle"></template><section><span style="background: #111827; color: #ffffff">STEP01</span><span style="color: rgb(17, 24, 39); border-bottom: 4px solid #FDE68A"><span>标题层级</span></span><span style="color: #059669">01</span></section>
<template data-el="paragraph"></template><p style="color: #4B5563">正文有<a href="#" style="color: #059669; border-bottom: 1px dashed #059669">链接</a>和<code style="background: #efefef; color: #059669">code</code></p>
<template data-el="code_block"></template><section><code style="color: #7DD3FC">const a = 1</code></section>
<template data-el="table"></template><table style="border-top: 2px solid #374151"><thead><tr><th style="background: #F9FAFB; border-bottom: 2px solid #E5E7EB">表头</th></tr></thead><tbody><tr><td style="border-bottom: 1px solid #E5E7EB">格子</td></tr></tbody></table>
</div>`;

const doc = () => domino.createDocument(`<html><body>${ARTICLE}</body></html>`);

test('element style is validated and compared by value', () => {
  assert.deepEqual(normalizeElementStyle({ bodyColor: '#abcdef', letterSpacing: 9, textAlign: 'center', textIndent: 'yes', junk: 1, tableFontSize: 12.4 }), { bodyColor: '#ABCDEF', letterSpacing: 4, tableFontSize: 12 });
  assert.equal(elementStyleKey({}), elementStyleKey(undefined));
  assert.equal(elementStyleKey({ linkColor: '#112233', bodyColor: '#445566' }), elementStyleKey({ bodyColor: '#445566', linkColor: '#112233' }));
});

test('ink colours are greys and near-blacks, accents are not', () => {
  assert.ok(isInkColor('#111827'));
  assert.ok(isInkColor('rgb(17, 24, 39)'));
  assert.ok(isInkColor('#E2E8F0'));
  assert.ok(!isInkColor('#059669'));
  assert.ok(!isInkColor('#EA580C'));
});

test('overrides land on the right elements and leave accents alone', () => {
  const document = doc();
  const root = document.getElementById('root') as unknown as HTMLElement;
  applyElementStyle(root, { headingColor: '#C2410C', bodyColor: '#222222', textIndent: true, linkColor: '#2563EB', codeBackground: '#FFF7ED', tableHeadBackground: '#FEF3C7', tableBorderColor: '#999999', tableFontSize: 13 });
  const spans = root.querySelectorAll('section span');
  assert.equal((spans[0] as HTMLElement).style.color, '#ffffff', '色块上的白字不动');
  assert.equal((spans[1] as HTMLElement).style.color, '#C2410C', '标题墨色换掉');
  assert.equal((spans[3] as HTMLElement).style.color, '#059669', '强调色编号不动');
  const p = root.querySelector('p') as HTMLElement;
  assert.equal(p.style.color, '#222222');
  assert.equal(p.style.textIndent, '2em');
  assert.equal((root.querySelector('a') as HTMLElement).style.color, '#2563EB');
  assert.equal((root.querySelector('a') as HTMLElement).style.borderBottomColor, '#2563EB');
  assert.equal((root.querySelector('p code') as HTMLElement).style.background, '#FFF7ED');
  assert.notEqual((root.querySelector('section code') as HTMLElement).style.background, '#FFF7ED', '代码块里的不算行内代码');
  assert.equal((root.querySelector('th') as HTMLElement).style.background, '#FEF3C7');
  assert.equal((root.querySelector('td') as HTMLElement).style.borderBottomColor, '#999999');
  assert.equal((root.querySelector('td') as HTMLElement).style.fontSize, '13px');
  assert.equal((root.querySelector('table') as HTMLElement).style.borderTopColor, '#999999');
});

test('clicking an element in the preview maps to the right studio section', () => {
  const document = doc();
  const root = document.getElementById('root')!;
  const at = (selector: string) => sectionAt(root.querySelector(selector)!, root).section;
  assert.equal(at('section span span'), 'heading');
  assert.equal(at('p'), 'body');
  assert.equal(at('a'), 'link');
  assert.equal(at('p code'), 'code');
  assert.equal(at('section code'), 'codeBlock');
  assert.equal(at('td'), 'table');
});

test('schemes and the saved current style keep element overrides', () => {
  const [scheme] = parseImportedStyleSchemes(JSON.stringify([{ name: '带微调', themeId: 'emerald', layoutId: 'minimalist', elementStyle: { linkColor: '#2563eb', bogus: 1 } }]));
  assert.deepEqual(scheme.elementStyle, { linkColor: '#2563EB' });
  const [plain] = parseImportedStyleSchemes(JSON.stringify([{ name: '没有', themeId: 'emerald' }]));
  assert.equal(plain.elementStyle, undefined);
  const featured = STYLE_SCHEMES[0];
  assert.ok(styleSchemeMatchesSelection(featured, { ...featured, elementStyle: {} }), '空的微调等于没有');
  assert.ok(!styleSchemeMatchesSelection(featured, { ...featured, elementStyle: { bodyColor: '#000000' } }));
  assert.equal(findActiveStyleScheme({ ...featured, elementStyle: { bodyColor: '#000000' } }), undefined);
  const restored = normalizeStyleSelection(JSON.parse(JSON.stringify({ ...featured, elementStyle: { paper: '#fafafa' } })));
  assert.equal(restored?.themeId, featured.themeId);
  assert.deepEqual(restored?.elementStyle, { paper: '#FAFAFA' });
  assert.equal(normalizeStyleSelection('nope'), null);
});

test('studio fields track changes, reset one at a time and are searchable', () => {
  const base: StudioValue = { selection: { ...STYLE_SCHEMES[0] }, density: 'standard', linkFootnotes: true };
  const field = (id: string) => STUDIO_FIELDS.find((item) => item.id === id)!;
  let value = field('headingColor').set(base, '#C2410C');
  value = field('density').set(value, 'compact');
  value = field('layout').set(value, 'magazine');
  const { fields, counts } = changedFields(value, base);
  assert.ok(fields.has('headingColor') && fields.has('density') && fields.has('layout'));
  assert.equal(counts.get('heading'), 2, '标题颜色 + 换版式带来的标题字重');
  assert.equal(value.selection.typography.bodySize, 15, '换版式恢复版式默认字号');
  value = field('headingColor').set(value, field('headingColor').get(base));
  assert.ok(!changedFields(value, base).fields.has('headingColor'), '单项还原');
  assert.equal(value.selection.elementStyle?.headingColor, undefined);
  const theme = field('theme').set(base, 'custom-8B5E3C');
  assert.equal(theme.selection.themeId, 'custom-8B5E3C');
  assert.ok(matchField(field('lineHeight'), '行距'));
  assert.ok(matchField(field('tableBorderColor'), '表格'));
  assert.ok(!matchField(field('tableBorderColor'), '引用'));
  assert.ok(STUDIO_FIELDS.every((item) => item.get(base) !== null), '每一项都读得出来');
});
