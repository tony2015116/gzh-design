import test from 'node:test';
import assert from 'node:assert/strict';
import { clampSplit, DEFAULT_SPLIT } from '../src/features/layout/splitPane';

test('clampSplit keeps both panes at least 320px wide', () => {
  assert.equal(clampSplit(10, 1280), 25);
  assert.equal(clampSplit(95, 1280), 75);
  assert.equal(clampSplit(42, 1280), 42);
});

test('clampSplit falls back to half when the window is too narrow or input is bad', () => {
  assert.equal(clampSplit(30, 600), DEFAULT_SPLIT);
  assert.equal(clampSplit(Number.NaN, 1600), DEFAULT_SPLIT);
  assert.equal(clampSplit(30, 0), DEFAULT_SPLIT);
});

test('预览区有下限：手机按 iPhone mini 原大，宽屏最多缩到 80%', async () => {
  const { previewMinWidth, PHONE_FRAME_PX } = await import('../src/features/layout/splitPane');
  assert.equal(PHONE_FRAME_PX, 397);
  const phone = previewMinWidth(375);
  const desktop = previewMinWidth(677);
  assert.equal(phone, 397 + 32, '手机外框不缩放');
  assert.equal(desktop, Math.ceil(677 * 0.8) + 40);
  // 1280 宽：往右拖到底，预览区停在下限
  const width = 1280;
  const pct = clampSplit(99, width, 320, phone);
  assert.ok(width * (1 - pct / 100) >= phone - 1);
  assert.ok(width * (1 - clampSplit(99, width, 320, desktop) / 100) >= desktop - 1);
  // 往左拖照样受编辑区 320 的限制
  assert.equal(clampSplit(1, width, 320, phone), 25);
  // 放不下两个下限：先保编辑区
  assert.equal(clampSplit(70, 800, 320, desktop), 40);
});
