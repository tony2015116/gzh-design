import test from 'node:test';
import assert from 'node:assert/strict';
import { groupTimeline } from '../src/features/agent/agentTimeline';
import { withNote } from '../src/features/agent/taskSkills';
import { buildAgentTypesetExtra } from '../src/ai/formatter';

test('连续的工具步骤收成一组，回复把它们隔开', () => {
  const items = groupTimeline([
    { id: 1, role: 'you' }, { id: 2, role: 'tool' }, { id: 3, role: 'tool' },
    { id: 4, role: 'agent' }, { id: 5, role: 'tool' },
  ]);
  assert.deepEqual(items.map((item) => item.kind === 'steps' ? item.steps.length : item.entry.role), ['you', 2, 'agent', 1]);
});

test('补充要求接在任务提示后面，空的不加', () => {
  assert.equal(withNote('润色全文', '  '), '润色全文');
  assert.equal(withNote('润色全文', '保留口语'), '润色全文\n\n另外：保留口语');
});

test('一键排版换成 Skill 时仍带上萝卜的排版规则和偏好', () => {
  const text = buildAgentTypesetExtra(undefined, '卡片少一点');
  assert.match(text, /AI 一键排版/);
  assert.match(text, /萝卜的语法为准/);
  assert.match(text, /卡片少一点/);
  assert.doesNotMatch(text, /六、输出要求/);
});

test('改过的内置提示词：和内置一样就恢复；清空时先记着，运行时按内置的来', async () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  const { setTaskPrompt, loadTaskPrompts, effectivePrompt } = await import('../src/features/agent/taskSkills');
  assert.deepEqual(setTaskPrompt('polish', '只改错别字', '润色全文'), { polish: '只改错别字' });
  assert.equal(effectivePrompt(loadTaskPrompts().polish, '润色全文'), '只改错别字');
  assert.deepEqual(setTaskPrompt('polish', '', '润色全文'), { polish: '' });
  assert.equal(effectivePrompt(loadTaskPrompts().polish, '润色全文'), '润色全文');
  assert.deepEqual(setTaskPrompt('polish', ' 润色全文 ', '润色全文'), {});
  setTaskPrompt('polish', '只改错别字', '润色全文');
  assert.deepEqual(setTaskPrompt('polish', null), {});
  assert.equal(store.has('luobo_task_prompts'), false);
});
