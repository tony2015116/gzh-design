import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};

test('自定义写作任务：新建、修改、删除，坏数据被丢掉', async () => {
  const { saveCustomTask, loadCustomTasks, removeCustomTask } = await import('../src/features/agent/customTasks');
  const task = { id: 'c1', label: ' 小红书风 ', hint: '种草口吻', icon: 'Flame', color: 'orange' as const, mode: 'prompt' as const, prompt: '改成种草笔记', replyOnly: false };
  assert.equal(saveCustomTask(task)[0].label, '小红书风');
  assert.equal(saveCustomTask({ ...task, hint: '新说明' }).length, 1, '同一个 id 是修改');
  assert.equal(loadCustomTasks()[0].hint, '新说明');
  store.set('luobo_custom_tasks', JSON.stringify([...JSON.parse(store.get('luobo_custom_tasks')!), { id: 'x' }, { id: 'y', label: '坏颜色', color: 'pink' }]));
  const loaded = loadCustomTasks();
  assert.deepEqual(loaded.map((item) => item.label), ['小红书风', '坏颜色']);
  assert.equal(loaded[1].color, 'green');
  assert.deepEqual(removeCustomTask('c1').map((item) => item.id), ['y']);
  removeCustomTask('y');
  assert.equal(store.has('luobo_custom_tasks'), false);
});

test('自定义任务发出去的话：提示词 / Skill + 补充要求 / 只回复', async () => {
  const { customTaskPrompt, validateCustomTask } = await import('../src/features/agent/customTasks');
  assert.equal(customTaskPrompt({ label: '小红书风', mode: 'prompt', prompt: '改成种草笔记', replyOnly: false }, false), '改成种草笔记');
  assert.match(customTaskPrompt({ label: '出金句', mode: 'prompt', prompt: '挑 5 句金句', replyOnly: true }, false), /挑 5 句金句\n\n结果写在回复里，不要改文章。/);
  const withSkill = customTaskPrompt({ label: '小红书风', mode: 'skill', prompt: '保留数字', replyOnly: false }, true);
  assert.match(withSkill, /这次的任务是「小红书风」/);
  assert.match(withSkill, /另外：保留数字/);
  assert.equal(validateCustomTask({ label: '', mode: 'prompt', prompt: 'x' }), '给任务起个名字');
  assert.equal(validateCustomTask({ label: 'a', mode: 'prompt', prompt: ' ' }), '写一下要它怎么做');
  assert.equal(validateCustomTask({ label: 'a', mode: 'skill', prompt: '' }), '选一个 Skill');
  assert.equal(validateCustomTask({ label: 'a', mode: 'skill', prompt: '', skillId: 's' }), '');
});

test('图标名都能找到，找不到的回到默认', async () => {
  const { TASK_ICON_GROUPS, taskIcon } = await import('../src/features/agent/taskIcons');
  const all = TASK_ICON_GROUPS.flatMap((group) => group.icons);
  assert.equal(all.length, 40);
  assert.equal(new Set(all.map((item) => item.id)).size, 40);
  for (const item of all) assert.ok(item.icon, item.id);
  assert.equal(taskIcon('没有这个'), taskIcon('Sparkles'));
});
