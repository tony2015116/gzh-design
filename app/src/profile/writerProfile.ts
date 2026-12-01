// 写作档案：记录作者偏好的一份 Markdown，注入到所有 AI 功能的提示词里。
// 学习规则来自 skills/gzh-writer-profile/SKILL.md（与 Agent 共用同一份说明）。
import learnerSource from '../../../skills/gzh-writer-profile/SKILL.md?raw';
import { diffLines } from '../ai/aiOutputCheck';
import { parseSkillMarkdown } from '../skills/skillFormat';

export const PROFILE_KEY = 'luobo_writer_profile_v1';
export const BASELINE_KEY = 'luobo_profile_baseline_v1';
const HISTORY_LIMIT = 10;

export const DEFAULT_PROFILE = `# 写作档案

## 关于我

## 我的读者

## 语气与用词

## 不要这样写

## 标题与开头

## 结构与排版
`;

export interface ProfileVersion {
  content: string;
  at: string;
  reason: string;
}

export interface WriterProfileState {
  content: string;
  autoLearn: boolean;
  updatedAt: string | null;
  history: ProfileVersion[];
}

const DEFAULT_STATE: WriterProfileState = { content: DEFAULT_PROFILE, autoLearn: true, updatedAt: null, history: [] };

export function loadProfile(): WriterProfileState {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
    if (!parsed || typeof parsed.content !== 'string') return { ...DEFAULT_STATE };
    return { ...DEFAULT_STATE, ...parsed, history: Array.isArray(parsed.history) ? parsed.history : [] };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function persist(state: WriterProfileState): WriterProfileState {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(state));
  return state;
}

/** 保存新内容，旧版本进入历史，便于撤销 */
export function saveProfileContent(content: string, reason: string): WriterProfileState {
  const current = loadProfile();
  const next = content.trim() ? `${content.trim()}\n` : DEFAULT_PROFILE;
  if (next === current.content) return current;
  const history = [{ content: current.content, at: current.updatedAt || new Date().toISOString(), reason }, ...current.history].slice(0, HISTORY_LIMIT);
  return persist({ ...current, content: next, updatedAt: new Date().toISOString(), history });
}

export function restoreProfileVersion(index: number): WriterProfileState {
  const current = loadProfile();
  const version = current.history[index];
  if (!version) return current;
  return saveProfileContent(version.content, '恢复历史版本');
}

export function setAutoLearn(autoLearn: boolean): WriterProfileState {
  return persist({ ...loadProfile(), autoLearn });
}

/** 档案里的偏好条目（以 - 开头的行） */
export function profileRules(content: string): string[] {
  return content.split('\n').map((line) => line.trim()).filter((line) => /^[-*]\s+\S/.test(line));
}

/** 注入到 AI 提示词的段落；档案为空时不注入 */
export function profilePromptSection(content: string = loadProfile().content): string {
  if (profileRules(content).length === 0) return '';
  return [
    '===== 作者的写作档案（优先遵守）=====',
    '下面是这位作者长期的写作偏好。与默认做法冲突时以档案为准；但不编造事实、不丢内容、保留排版语法这些底线始终优先。',
    content.trim(),
  ].join('\n');
}

/* ============================================================
 * 学习：从“AI 结果 → 作者改后版本”的差异里提炼偏好
 * ============================================================ */

export interface LearningBaseline {
  text: string;
  label: string;
  at: string;
}

export function setLearningBaseline(text: string, label: string) {
  try {
    localStorage.setItem(BASELINE_KEY, JSON.stringify({ text, label, at: new Date().toISOString() }));
  } catch { /* 基线只用于学习，存不下就跳过这次学习 */ }
}

export function loadLearningBaseline(): LearningBaseline | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(BASELINE_KEY) || 'null');
    return parsed && typeof parsed.text === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function clearLearningBaseline() {
  localStorage.removeItem(BASELINE_KEY);
}

export interface EditEvidence {
  pairs: Array<{ before: string; after: string }>;
  changedLines: number;
}

const MAX_EVIDENCE_PAIRS = 30;
const meaningful = (line: string) => line.replace(/[\s*_#>`|-]/g, '').length >= 4;
/** 只保留文字：去掉标点、空格和 Markdown 标记，用来判断是不是只改了标点 */
const lettersOnly = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '');

/** 编辑距离，超过 limit 就提前停止 */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length];
}

/** 错别字、标点之类的小修改不算偏好 */
function isTrivialEdit(before: string, after: string): boolean {
  const a = lettersOnly(before);
  const b = lettersOnly(after);
  if (a === b) return true;
  return a.length > 0 && b.length > 0 && editDistance(a, b, 2) <= 2;
}

/**
 * 纯函数：比较 AI 给出的版本和作者最终版本，取出作者改过的段落。
 * 改动太少（没什么可学）或太多（多半已经换成别的文章）时返回 null。
 */
export function collectEditEvidence(aiVersion: string, finalVersion: string): EditEvidence | null {
  const diff = diffLines(aiVersion, finalVersion);
  if (!diff) return null;
  const pairs: Array<{ before: string; after: string }> = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const before = removed.filter(meaningful).join('\n');
    const after = added.filter(meaningful).join('\n');
    if ((before || after) && !isTrivialEdit(before, after)) pairs.push({ before, after });
    removed = [];
    added = [];
  };
  for (const line of diff) {
    if (line.kind === 'removed') removed.push(line.text);
    else if (line.kind === 'added') added.push(line.text);
    else flush();
  }
  flush();

  const total = Math.max(aiVersion.split('\n').filter(meaningful).length, 1);
  const changedLines = diff.filter((line) => line.kind !== 'same' && meaningful(line.text)).length;
  if (pairs.length === 0) return null;
  if (changedLines / (total * 2) > 0.6) return null;
  return { pairs: pairs.slice(0, MAX_EVIDENCE_PAIRS), changedLines };
}

const learner = parseSkillMarkdown(learnerSource);

export function buildLearnSystemPrompt(): string {
  return [
    '你在「公众号排版工作台」桌面版里维护作者的写作档案。没有文件系统，不能提问。',
    '输出要求：只输出一个 JSON 对象，不要任何其他文字，格式为',
    '{"changed": true 或 false, "learned": ["每条一句话，说明新增、修改或删除了哪条偏好"], "profile": "更新后的完整档案 Markdown"}',
    '没有值得记住的内容时输出 {"changed": false, "learned": [], "profile": ""}。',
    '',
    `===== Skill：${learner.displayName} =====`,
    learner.body,
  ].join('\n');
}

export function buildLearnUserContent(profile: string, evidence: { edits?: EditEvidence; statement?: string; context?: string }): string {
  const parts = ['## 当前写作档案', profile.trim(), ''];
  if (evidence.statement) parts.push('## 作者明确说的要求', evidence.statement.trim(), '');
  if (evidence.context) parts.push('## 背景', evidence.context.trim(), '');
  if (evidence.edits) {
    parts.push('## 作者对 AI 结果的修改（AI 写的 → 作者改成的）');
    evidence.edits.pairs.forEach((pair, index) => {
      parts.push(`### 修改 ${index + 1}`, `AI：${pair.before || '（无，作者新增）'}`, `作者：${pair.after || '（删除）'}`);
    });
  }
  return parts.join('\n');
}

export interface LearnResult {
  changed: boolean;
  learned: string[];
  profile: string;
}

/** 纯函数：容错解析模型返回的 JSON；格式不对或档案明显异常时视为没有变化 */
export function parseLearnResult(raw: string): LearnResult {
  const none: LearnResult = { changed: false, learned: [], profile: '' };
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return none;
  try {
    const data = JSON.parse(raw.slice(start, end + 1)) as Partial<LearnResult>;
    const profile = typeof data.profile === 'string' ? data.profile.trim() : '';
    if (!data.changed || !profile.startsWith('#') || profile.length > 6000) return none;
    const learned = Array.isArray(data.learned) ? data.learned.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, 8) : [];
    return { changed: true, learned, profile };
  } catch {
    return none;
  }
}
