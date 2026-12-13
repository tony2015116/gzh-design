/**
 * 改文流程：几个 Skill 按顺序配合，比如「公众号定稿：改写 → 去 AI 味 → 发布前检查」。
 * 存在本机；可以设一套为默认，打开 Agent 和每轮发送后都自动选上（不想用时点 × 去掉）。
 */
export interface SkillFlow {
  id: string;
  name: string;
  /** 按顺序执行的 Skill id */
  skillIds: string[];
  isDefault?: boolean;
}

const KEY = 'luobo_skill_flows';
const MAX_FLOWS = 20;

export function loadFlows(): SkillFlow[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list
      .filter((item): item is SkillFlow => item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.skillIds))
      .map((item) => ({ id: item.id, name: item.name, skillIds: item.skillIds.filter((id) => typeof id === 'string'), ...(item.isDefault ? { isDefault: true } : {}) }));
  } catch {
    return [];
  }
}

function saveFlows(flows: SkillFlow[]) {
  try { localStorage.setItem(KEY, JSON.stringify(flows)); } catch { /* 只在本次生效 */ }
}

/** 存一套；同名的覆盖。返回新的列表 */
export function addFlow(name: string, skillIds: string[]): SkillFlow[] {
  const clean = name.trim().slice(0, 30);
  if (!clean) throw new Error('给流程起个名字');
  if (skillIds.length < 1) throw new Error('先在 Skill 菜单里选几个 Skill');
  const flows = loadFlows();
  const same = flows.find((flow) => flow.name === clean);
  const next = same
    ? flows.map((flow) => (flow === same ? { ...flow, skillIds: [...skillIds] } : flow))
    : [...flows, { id: `flow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: clean, skillIds: [...skillIds] }];
  if (next.length > MAX_FLOWS) throw new Error(`最多存 ${MAX_FLOWS} 套流程`);
  saveFlows(next);
  return next;
}

export function removeFlow(id: string): SkillFlow[] {
  const next = loadFlows().filter((flow) => flow.id !== id);
  saveFlows(next);
  return next;
}

/** 设为默认（再点一次取消）；只有一套是默认 */
export function toggleDefaultFlow(id: string): SkillFlow[] {
  const flows = loadFlows();
  const turningOn = !flows.find((flow) => flow.id === id)?.isDefault;
  const next = flows.map((flow) => {
    const { isDefault: _drop, ...rest } = flow;
    void _drop;
    return turningOn && flow.id === id ? { ...rest, isDefault: true } : rest;
  });
  saveFlows(next);
  return next;
}

/** 默认流程里还在的 Skill（删掉的 Skill 跳过） */
export function defaultFlowSkills(available: string[]): string[] {
  const flow = loadFlows().find((item) => item.isDefault);
  return flow ? flow.skillIds.filter((id) => available.includes(id)) : [];
}
