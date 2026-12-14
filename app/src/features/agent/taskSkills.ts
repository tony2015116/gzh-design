/**
 * 写作任务（润色改写、去 AI 味……）可以换成作者自己的 Skill：
 * 绑定了就用那个 Skill 去做，没绑定（或 Skill 被删掉了）才用内置提示词。存在本机。
 */
const KEY = 'luobo_task_skills';

export type TaskSkillMap = Record<string, string>;

export function loadTaskSkills(): TaskSkillMap {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

/** 绑定 / 解绑（skillId 为 null 时改回内置提示词）；返回新的对应表 */
export function setTaskSkill(taskId: string, skillId: string | null): TaskSkillMap {
  const map = loadTaskSkills();
  if (skillId) map[taskId] = skillId;
  else delete map[taskId];
  try {
    if (Object.keys(map).length) localStorage.setItem(KEY, JSON.stringify(map));
    else localStorage.removeItem(KEY);
  } catch { /* 只在本次生效 */ }
  return map;
}

/** 这个任务现在用哪个 Skill：绑定了且 Skill 还在才算 */
export function boundSkill<T extends { id: string }>(map: TaskSkillMap, taskId: string, skills: T[]): T | null {
  const id = map[taskId];
  return id ? skills.find((skill) => skill.id === id) ?? null : null;
}

/** 看名字和简介像不像做这件事的 Skill：给选 Skill 时排在前面、标「推荐」 */
const HINTS: Record<string, RegExp> = {
  polish: /润色|改写|polish|rewrite|edit/i,
  deai: /ai\s*味|去\s*ai|humaniz|人味|自然/i,
  trim: /精简|压缩|删减|trim|shorten|concise/i,
  illustrate: /配图|插图|插画|生图|illustrat|image|picture/i,
  typeset: /排版|结构|小标题|format|layout|typeset/i,
  titles: /标题|title|headline/i,
  digest: /摘要|导语|summary|digest|abstract/i,
  check: /检查|校对|审校|precheck|proofread|check|lint/i,
};

export function suggestsTask(taskId: string, skill: { displayName: string; description: string; dir?: string }): boolean {
  const pattern = HINTS[taskId];
  return pattern ? pattern.test(`${skill.displayName}\n${skill.description}\n${skill.dir ?? ''}`) : false;
}

/* ---------- 每个任务的「补充要求」：每次点这个任务都会带上 ---------- */
const NOTES_KEY = 'luobo_task_notes';

export function loadTaskNotes(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[1].trim())));
  } catch {
    return {};
  }
}

export function setTaskNote(taskId: string, note: string): Record<string, string> {
  const notes = loadTaskNotes();
  const clean = note.trim().slice(0, 500);
  if (clean) notes[taskId] = clean;
  else delete notes[taskId];
  try {
    if (Object.keys(notes).length) localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
    else localStorage.removeItem(NOTES_KEY);
  } catch { /* 只在本次生效 */ }
  return notes;
}

/** 内置提示词或 Skill 的话后面接上补充要求 */
export function withNote(prompt: string, note?: string): string {
  const clean = note?.trim();
  return clean ? `${prompt}\n\n另外：${clean}` : prompt;
}

/* ---------- 改过的内置提示词：每个任务一份，没改就用内置的 ---------- */
const PROMPTS_KEY = 'luobo_task_prompts';

export function loadTaskPrompts(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(PROMPTS_KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

/** 改提示词；prompt 为 null 或和内置的一样时恢复内置。清空了也先记着（正在重写），运行时空的按内置的来 */
export function setTaskPrompt(taskId: string, prompt: string | null, builtIn = ''): Record<string, string> {
  const prompts = loadTaskPrompts();
  const clean = prompt?.slice(0, 4000) ?? null;
  if (clean !== null && clean.trim() !== builtIn.trim()) prompts[taskId] = clean;
  else delete prompts[taskId];
  try {
    if (Object.keys(prompts).length) localStorage.setItem(PROMPTS_KEY, JSON.stringify(prompts));
    else localStorage.removeItem(PROMPTS_KEY);
  } catch { /* 只在本次生效 */ }
  return prompts;
}

/** 实际要发出去的提示词：改过且不是空的用改过的 */
export function effectivePrompt(custom: string | undefined, builtIn: string): string {
  return custom?.trim() ? custom.trim() : builtIn;
}
