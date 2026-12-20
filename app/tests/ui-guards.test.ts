import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmDialog, registerConfirmHost, type PendingConfirm } from '../src/components/ui/confirm';
import { setTaskPrompt, loadTaskPrompts } from '../src/features/agent/taskSkills';

test('确认框：挂了 ConfirmHost 时把请求交给它，按用户的选择返回', async () => {
  let seen: PendingConfirm | null = null;
  registerConfirmHost((request) => { seen = request; request.resolve(true); });
  try {
    assert.equal(await confirmDialog({ title: '清空文风？', danger: true }), true);
    assert.equal(seen!.title, '清空文风？');
    assert.equal(seen!.danger, true);
  } finally {
    registerConfirmHost(null);
  }
});

test('确认框：取消时返回 false', async () => {
  registerConfirmHost((request) => request.resolve(false));
  try {
    assert.equal(await confirmDialog({ title: '删除？' }), false);
  } finally {
    registerConfirmHost(null);
  }
});

test('确认框：没挂 ConfirmHost、也没有 window 时不执行（返回 false）', async () => {
  assert.equal(await confirmDialog({ title: '删除？' }), false);
});

test('提示词恢复默认后可以撤销：把原文写回去', () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  setTaskPrompt('polish', '我的提示词');
  setTaskPrompt('polish', null);
  assert.equal(loadTaskPrompts().polish, undefined);
  setTaskPrompt('polish', '我的提示词');
  assert.equal(loadTaskPrompts().polish, '我的提示词');
});
