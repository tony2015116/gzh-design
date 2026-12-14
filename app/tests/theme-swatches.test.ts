import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CUSTOM_SWATCHES, addCustomSwatch, cleanSwatches, loadSwatches, removeSwatch, restoreDefaults, saveSwatches } from '../src/features/studio/themeSwatches';
import { THEMES } from '../src/core/theme';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, map };
};
const presetId = Object.keys(THEMES)[0];

test('主题色：加自己的颜色（去重、大写、最多 12 个），删预设和自定义，恢复默认', () => {
  let value = cleanSwatches(null);
  value = addCustomSwatch(value, '#c2185b')!;
  value = addCustomSwatch(value, '#C2185B')!;
  assert.deepEqual(value.custom, ['#C2185B']);
  value = removeSwatch(value, { presetId });
  assert.deepEqual(value.hidden, [presetId]);
  value = removeSwatch(value, { hex: '#c2185b' });
  assert.deepEqual(value.custom, []);
  assert.deepEqual(restoreDefaults(value).hidden, []);
  let full = cleanSwatches({ custom: Array.from({ length: 20 }, (_, i) => `#0000${String(i).padStart(2, '0')}`) });
  assert.equal(full.custom.length, MAX_CUSTOM_SWATCHES);
  assert.equal(addCustomSwatch(full, '#FFFFFF'), null);
  full = addCustomSwatch(full, full.custom[0])!;
  assert.equal(full.custom.length, MAX_CUSTOM_SWATCHES, '已有的不算新加');
});

test('主题色：坏数据被清掉；全是默认时不占存储', () => {
  assert.deepEqual(cleanSwatches({ hidden: ['不存在', presetId, presetId], custom: ['不是颜色', '#aabbcc', 3] }), { hidden: [presetId], custom: ['#AABBCC'] });
  const storage = memory();
  saveSwatches({ hidden: [presetId], custom: ['#112233'] }, storage);
  assert.deepEqual(loadSwatches(storage), { hidden: [presetId], custom: ['#112233'] });
  saveSwatches({ hidden: [], custom: [] }, storage);
  assert.equal(storage.map.size, 0);
});
