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
