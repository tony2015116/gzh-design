import test from 'node:test';
import assert from 'node:assert/strict';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const domino = require('@mixmark-io/domino');
import { lineHeightRatio, nearestThemeId, parseColor, sniffScheme, toPx } from '../src/features/import/schemeSniff';
import { DEFAULT_TYPOGRAPHY_CONFIG } from '../src/core/typography';
import { DEFAULT_COMPONENT_STYLE_CONFIG } from '../src/core/componentStyle';
import { DEFAULT_EMPHASIS_CONFIG } from '../src/core/emphasis';
import type { CurrentStyleSelection } from '../src/core/styleScheme';

const base: CurrentStyleSelection = {
  themeId: 'emerald', layoutId: 'minimalist', imageStyleId: 'default',
  emphasis: { ...DEFAULT_EMPHASIS_CONFIG }, typography: { ...DEFAULT_TYPOGRAPHY_CONFIG }, componentStyle: { ...DEFAULT_COMPONENT_STYLE_CONFIG },
};

const para = (text: string) => `<p style="margin-bottom: 20px; line-height: 2;"><span style="font-size: 16px; color: rgb(62,62,62); font-family: 'Songti SC', serif;">${text}</span></p>`;
const ARTICLE = `<html><body><h1 id="activity-name"> 一篇蓝色调的文章 </h1>
<div id="js_content"><section style="padding-left: 20px; padding-right: 20px;">
  <h2 style="color: #2563EB; border-left: 4px solid #2563EB;">小标题</h2>
  ${para('这是一段足够长的正文文字，用来判断字号、行距和段落间距是多少。'.repeat(2))}
  ${para('第二段同样足够长的正文，里面有<strong style="background-color: #C9D9EA;">加粗带底色</strong>的重点。'.repeat(2))}
  <blockquote style="border-left: 3px solid rgb(37, 99, 235); padding-left: 12px; border-radius: 8px;">一段引用文字，长度也要够长才会被当作段落来统计。</blockquote>
  ${para('第三段正文，继续凑够文字量，让统计结果稳定一些，不受个别段落影响。')}
</section></div></body></html>`;

test('typography, accent, emphasis and quote style are read from inline styles', () => {
  const result = sniffScheme(domino.createDocument(ARTICLE), base);
  assert.equal(result.title, '一篇蓝色调的文章');
  const { typography, emphasis, componentStyle, themeId } = result.selection;
  assert.equal(typography.bodySize, 16);
  assert.equal(typography.lineHeight, 2);
  assert.equal(typography.paragraphSpacing, 20);
  assert.equal(typography.contentPaddingX, 20);
  assert.equal(typography.fontFamilyId, 'reading-serif');
  assert.equal(result.accent, '#2563EB');
  assert.equal(themeId, 'ocean');
  assert.deepEqual(emphasis, { styleId: 'soft-fill', color: '#C9D9EA' });
  assert.equal(componentStyle.quoteStyle, 'accent-line');
  assert.equal(componentStyle.componentRadius, 'rounded');
  assert.ok(result.notes.some((note) => note.includes('16px')));
});

test('values outside the supported range are clamped, missing ones keep the base', () => {
  const doc = domino.createDocument(`<div id="js_content">${'<p style="line-height: 40px;"><span style="font-size: 20px;">一段没有写间距也没有颜色的长文字，凑够二十个字以上。</span></p>'.repeat(3)}</div>`);
  const result = sniffScheme(doc, base);
  assert.equal(result.selection.typography.bodySize, 18, '超出 13–18 的范围要夹住');
  assert.equal(result.selection.typography.lineHeight, 2);
  assert.equal(result.selection.themeId, 'emerald', '没有强调色就沿用');
  assert.equal(result.selection.typography.paragraphSpacing, base.typography.paragraphSpacing);
});

test('pages without a WeChat body or without text are rejected with a reason', () => {
  assert.throws(() => sniffScheme(domino.createDocument('<p>x</p>'), base), /没有找到正文/);
  assert.throws(() => sniffScheme(domino.createDocument('<div id="js_content"><img src="a"></div>'), base), /纯图片/);
});

test('unit and color helpers', () => {
  assert.equal(toPx('1.5em', 16), 24);
  assert.equal(toPx('12pt'), 16);
  assert.equal(lineHeightRatio('28px', 16), 1.75);
  assert.deepEqual(parseColor('#abc'), [170, 187, 204]);
  assert.equal(parseColor('rgba(0,0,0,0.1)'), undefined);
  assert.equal(nearestThemeId(parseColor('#1D4ED8')!), 'ocean');
  assert.equal(nearestThemeId(parseColor('#10B981')!), 'emerald');
});
