import test from 'node:test';
import assert from 'node:assert/strict';
import { SHORTCUTS, formatBinding, matchShortcut } from '../src/features/commands/shortcuts';
import { filterCommands, type Command } from '../src/features/commands/commands';

const key = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

test('shortcuts match on Windows and Mac, with exact modifiers', () => {
  assert.equal(matchShortcut(key('k', { ctrlKey: true }), false), 'palette');
  assert.equal(matchShortcut(key('k', { metaKey: true }), true), 'palette');
  assert.equal(matchShortcut(key('C', { ctrlKey: true, shiftKey: true }), false), 'copy');
  assert.equal(matchShortcut(key('c', { ctrlKey: true }), false), null, 'Ctrl+C 是普通复制，不能抢');
  assert.equal(matchShortcut(key('k', { ctrlKey: true, metaKey: true }), true), null);
  assert.equal(matchShortcut(key('F1'), false), 'cheatsheet');
});

test('shortcuts never collide with the editor or with each other', () => {
  const editorKeys = new Set(['b', 'i', 'e', 'f', 'z', 'y', 'a', 'd', '/', '[', ']', 'g', 'u']);
  const seen = new Set<string>();
  for (const binding of Object.values(SHORTCUTS)) {
    const id = `${binding.mod}-${binding.shift}-${binding.alt ?? false}-${binding.key}`;
    assert.ok(!seen.has(id), `重复的快捷键 ${id}`);
    seen.add(id);
    if (binding.mod && !binding.shift) assert.ok(!editorKeys.has(binding.key), `${binding.key} 被编辑器占用`);
  }
});

test('hints are formatted per platform', () => {
  assert.equal(formatBinding(SHORTCUTS.copy, false), 'Ctrl+Shift+C');
  assert.equal(formatBinding(SHORTCUTS.copy, true), '⌘⇧C');
  assert.equal(formatBinding(SHORTCUTS.cheatsheet, false), 'F1');
});

test('command filtering matches every term and ranks label prefixes first', () => {
  const run = () => {};
  const commands: Command[] = [
    { id: 'a', group: '操作', label: '导出图片', keywords: 'daochu export', run },
    { id: 'b', group: '套用风格方案', label: '海盐杂志', keywords: 'fangan', run },
    { id: 'c', group: '操作', label: '复制到公众号', keywords: 'fuzhi copy', run },
    { id: 'd', group: '文章', label: '公众号文章导入', run },
  ];
  assert.deepEqual(filterCommands(commands, '').map((c) => c.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(filterCommands(commands, 'copy').map((c) => c.id), ['c']);
  assert.deepEqual(filterCommands(commands, '公众号').map((c) => c.id), ['d', 'c']);
  assert.deepEqual(filterCommands(commands, '方案 海盐').map((c) => c.id), ['b']);
  assert.deepEqual(filterCommands(commands, '不存在').map((c) => c.id), []);
});
