import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLayout, canHideLayout, layoutFromSelection, loadCustomLayouts, loadHiddenLayouts, matchCustomLayout, saveCustomLayouts, saveHiddenLayouts,
} from '../src/core/customLayouts';
import { STYLE_SCHEMES, type CurrentStyleSelection } from '../src/core/styleScheme';
import { LAYOUT_STYLES } from '../src/core/style';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
};
const scheme = STYLE_SCHEMES[0];
const selection = (patch: Partial<CurrentStyleSelection> = {}): CurrentStyleSelection => ({
  themeId: scheme.themeId,
  layoutId: 'magazine',
  imageStyleId: 'polaroid',
  emphasis: { styleId: scheme.emphasis.styleId, color: '#AA0000' },
  typography: { ...scheme.typography, bodySize: 17 },
  componentStyle: { ...scheme.componentStyle },
  elementStyle: { letterSpacing: 1, textIndent: true, headingColor: '#123456', paper: '#FFF8EE' },
  ...patch,
});

test('存成我的版式：存底子、排版、组件、图片和强调样式；颜色不存', () => {
  const layout = layoutFromSelection(selection(), '  我的   杂志风  ', 'mylayout-1');
  assert.equal(layout.name, '我的 杂志风');
  assert.equal(layout.baseLayoutId, 'magazine');
  assert.equal(layout.imageStyleId, 'polaroid');
  assert.equal(layout.typography.bodySize, 17);
  assert.deepEqual(layout.elementStyle, { letterSpacing: 1, textIndent: true }, '标题颜色、纸色不进版式');
  assert.equal('color' in layout, false);
});

test('换成我的版式：样子换成版式里的，颜色保持现在的', () => {
  const layout = layoutFromSelection(selection(), '我的杂志风', 'mylayout-1');
  const now = selection({ themeId: 'other', layoutId: 'swiss', imageStyleId: 'default', emphasis: { styleId: scheme.emphasis.styleId, color: '#00AA00' }, elementStyle: { headingColor: '#654321', textAlign: 'left' } });
  const next = applyLayout(now, layout);
  assert.equal(next.layoutId, 'magazine');
  assert.equal(next.imageStyleId, 'polaroid');
  assert.equal(next.themeId, 'other', '主题色不动');
  assert.equal(next.emphasis.color, '#00AA00', '强调色不动');
  assert.deepEqual(next.elementStyle, { headingColor: '#654321', letterSpacing: 1, textIndent: true }, '自己调的颜色留着，版式的字距、缩进换上，原来的左对齐去掉');
  assert.ok(matchCustomLayout(next, [layout]), '换完以后认得出是这个版式');
  assert.equal(matchCustomLayout({ ...next, typography: { ...next.typography, bodySize: 15 } }, [layout]), null, '改了字号就不算了');
  assert.ok(matchCustomLayout({ ...next, themeId: 'third', elementStyle: { ...next.elementStyle, headingColor: '#000000' } }, [layout]), '只换颜色还算');
});

test('我的版式存取：坏数据、重复的、底子不认识的都丢掉', () => {
  const store = memory();
  const good = layoutFromSelection(selection(), '好的', 'mylayout-a');
  store.setItem('luobo_custom_layouts_v1', JSON.stringify([good, good, { ...good, id: 'x', baseLayoutId: 'nope' }, { id: 'y' }, 'junk']));
  assert.deepEqual(loadCustomLayouts(store).map((item) => item.id), ['mylayout-a']);
  saveCustomLayouts([], store);
  assert.deepEqual(loadCustomLayouts(store), []);
});

test('隐藏内置版式：可以恢复，至少留一个', () => {
  const store = memory();
  saveHiddenLayouts(['dark', 'dark', 'nope'], store);
  assert.deepEqual(loadHiddenLayouts(store), ['dark']);
  const all = Object.keys(LAYOUT_STYLES);
  const allButOne = all.slice(1);
  assert.equal(canHideLayout(all[0], allButOne), false, '只剩一个时不能再藏');
  assert.equal(canHideLayout('swiss', []), true);
  assert.equal(canHideLayout('dark', ['dark']), false, '已经藏了');
});
