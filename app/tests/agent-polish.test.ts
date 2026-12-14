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
