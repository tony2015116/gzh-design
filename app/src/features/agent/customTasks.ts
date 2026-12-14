/**
 * 作者自己加的写作任务（比如「小红书风」）：名称、图标、颜色、怎么做（提示词或 Skill）、
 * 结果是改文章还是只回复。存在本机，和内置任务放在一起显示。
 */
const KEY = 'luobo_custom_tasks';

export type TaskColor = 'green' | 'blue' | 'orange' | 'purple' | 'red' | 'gray';

export interface CustomTask {
  id: string;
  label: string;
  /** 卡片上的一句话说明 */
  hint: string;
  /** 图标名（见 taskIcons.ts） */
  icon: string;
  color: TaskColor;
  /** prompt：按提示词做；skill：用作者的 Skill 做，prompt 当补充要求 */
  mode: 'prompt' | 'skill';
  prompt: string;
  skillId?: string;
  /** 只在回复里给结果，不改文章 */
  replyOnly: boolean;
}

export const TASK_COLORS: Array<{ id: TaskColor; label: string; value: string }> = [
  { id: 'green', label: '绿', value: '#2a9d6f' },
  { id: 'blue', label: '蓝', value: '#4a72c4' },
  { id: 'orange', label: '橙', value: '#e0832b' },
  { id: 'purple', label: '紫', value: '#8b5cc7' },
  { id: 'red', label: '红', value: '#d4486a' },
  { id: 'gray', label: '灰', value: '#7d8a82' },
];

const COLOR_IDS = new Set(TASK_COLORS.map((color) => color.id));

function clean(value: unknown): CustomTask | null {
  if (!value || typeof value !== 'object') return null;
  const task = value as Partial<CustomTask>;
  if (typeof task.id !== 'string' || typeof task.label !== 'string' || !task.label.trim()) return null;
  return {
    id: task.id,
    label: task.label.trim().slice(0, 20),
    hint: typeof task.hint === 'string' ? task.hint.trim().slice(0, 40) : '',
    icon: typeof task.icon === 'string' ? task.icon : 'Sparkles',
    color: task.color && COLOR_IDS.has(task.color) ? task.color : 'green',
    mode: task.mode === 'skill' ? 'skill' : 'prompt',
    prompt: typeof task.prompt === 'string' ? task.prompt.slice(0, 4000) : '',
    skillId: typeof task.skillId === 'string' ? task.skillId : undefined,
    replyOnly: Boolean(task.replyOnly),
  };
}

export function loadCustomTasks(): CustomTask[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(value) ? value.map(clean).filter((task): task is CustomTask => Boolean(task)) : [];
  } catch {
    return [];
  }
}

function save(tasks: CustomTask[]): CustomTask[] {
  try {
    if (tasks.length) localStorage.setItem(KEY, JSON.stringify(tasks));
    else localStorage.removeItem(KEY);
  } catch { /* 只在本次生效 */ }
  return tasks;
}

/** 新建或修改（按 id）；返回新的列表 */
export function saveCustomTask(task: CustomTask): CustomTask[] {
  const ready = clean(task);
  if (!ready) return loadCustomTasks();
  const tasks = loadCustomTasks();
  const index = tasks.findIndex((item) => item.id === ready.id);
  if (index >= 0) tasks[index] = ready;
  else tasks.push(ready);
  return save(tasks);
}

export function removeCustomTask(id: string): CustomTask[] {
  return save(loadCustomTasks().filter((task) => task.id !== id));
}

export function newTaskId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 点这个任务时发给 Agent 的话。
 * 用 Skill 时提示词当补充要求；只回复的任务再叮嘱一句不要改文章。
 */
export function customTaskPrompt(task: Pick<CustomTask, 'label' | 'mode' | 'prompt' | 'replyOnly'>, withSkill: boolean): string {
  const reply = task.replyOnly ? '结果写在回复里，不要改文章。' : '';
  const prompt = task.prompt.trim();
  if (withSkill) return [`这次的任务是「${task.label}」。${reply}`, prompt && `另外：${prompt}`].filter(Boolean).join('\n\n');
  return [prompt || `按「${task.label}」的要求处理这篇文章。`, reply].filter(Boolean).join('\n\n');
}

/** 保存前检查，返回要提示的问题；没问题返回空字符串 */
export function validateCustomTask(task: Pick<CustomTask, 'label' | 'mode' | 'prompt' | 'skillId'>): string {
  if (!task.label.trim()) return '给任务起个名字';
  if (task.mode === 'prompt' && !task.prompt.trim()) return '写一下要它怎么做';
  if (task.mode === 'skill' && !task.skillId) return '选一个 Skill';
  return '';
}
