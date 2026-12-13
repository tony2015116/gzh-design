// Skill 注册表：Skill 都由用户自己添加——在 Skill 中心手动新建，或导入 SKILL.md / .zip / .skill。
// 存在本机 localStorage。排版和智能配图是软件自带的功能，不在这里。
import { parseSkillMarkdown, type ParsedSkill, type SkillOutputMode, type SkillReference } from './skillFormat';
import { storeSkillFiles } from './skillFiles';
import { readSkillZip } from './skillZip';

export interface SkillEntry {
  id: string;
  /** 保留字段：现在没有内置 Skill，始终为 false */
  builtin: boolean;
  /** 在软件里手动新建的（可以编辑说明） */
  custom: boolean;
  skill: ParsedSkill;
  /** 实际使用的结果形式：内置和声明了 gzh_output 的取声明值，其余可由用户切换 */
  output: SkillOutputMode;
  references: SkillReference[];
  importedAt?: string;
  fileName?: string;
  /** 从 GitHub 导入的：Skill 文件夹的地址，可以重新拉取更新 */
  origin?: string;
}

interface StoredSkill {
  id: string;
  fileName: string;
  source: string;
  references: SkillReference[];
  importedAt: string;
  output?: SkillOutputMode;
  custom?: boolean;
  origin?: string;
}

export const IMPORTED_SKILLS_KEY = 'luobo_imported_skills_v1';
export const MAX_IMPORTED_SKILLS = 20;
const MAX_SKILL_CHARS = 300_000;

function readStored(): StoredSkill[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(IMPORTED_SKILLS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.source === 'string') : [];
  } catch {
    return [];
  }
}

function writeStored(skills: StoredSkill[]) {
  try {
    localStorage.setItem(IMPORTED_SKILLS_KEY, JSON.stringify(skills));
  } catch {
    throw new Error('本机存储空间不足，无法保存 Skill。可以先删除一些不用的 Skill。');
  }
}

function toEntry(stored: StoredSkill): SkillEntry | null {
  try {
    const skill = parseSkillMarkdown(stored.source);
    // 用户选过的类型优先；没选过就用文件里声明的，都没有按“生成内容”
    const output = stored.output || (skill.outputDeclared ? skill.output : 'panel');
    return { id: stored.id, builtin: false, custom: Boolean(stored.custom), skill, output, references: stored.references || [], importedAt: stored.importedAt, fileName: stored.fileName, origin: stored.origin };
  } catch {
    return null;
  }
}

export function listSkills(): SkillEntry[] {
  return readStored().map(toEntry).filter((entry): entry is SkillEntry => entry !== null);
}

export function getSkill(id: string): SkillEntry | undefined {
  return listSkills().find((entry) => entry.id === id);
}

/** 导入 SKILL.md，或打包成 .zip / .skill 的 Skill 文件夹；同名 Skill 会被覆盖 */
export async function importSkillFile(file: File): Promise<SkillEntry> {
  const lower = file.name.toLowerCase();
  let source: string;
  let references: SkillReference[] = [];
  let files: Array<{ path: string; data: Uint8Array }> = [];
  if (lower.endsWith('.zip') || lower.endsWith('.skill')) {
    const zipped = await readSkillZip(await file.arrayBuffer());
    source = zipped.skillMarkdown;
    references = zipped.references;
    files = zipped.files;
  } else if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    source = await file.text();
  } else {
    throw new Error('请选择 SKILL.md，或打包好的 .zip / .skill 文件。');
  }

  const entry = saveImportedSkill(source, references, file.name);
  // 压缩包里的全部文件（含脚本）另存一份，Agent 运行时用（桌面版）
  await storeSkillFiles(entry.id, files);
  return entry;
}

/**
 * 存一个导入的 Skill（文件或 GitHub）。同名的覆盖，并保留作者选过的结果形式；
 * 资料太多时只保留 SKILL.md 本身，提示词仍然可用。
 */
export function saveImportedSkill(source: string, references: SkillReference[], fileName: string, origin?: string): SkillEntry {
  const skill = parseSkillMarkdown(source);
  const size = source.length + references.reduce((sum, reference) => sum + reference.text.length, 0);
  if (size > MAX_SKILL_CHARS) references = [];
  const all = readStored();
  const sameName = (item: StoredSkill) => {
    try { return parseSkillMarkdown(item.source).name === skill.name; } catch { return false; }
  };
  const previous = all.find((item) => !item.custom && sameName(item));
  const stored = all.filter((item) => !sameName(item));
  if (stored.length >= MAX_IMPORTED_SKILLS) throw new Error(`最多导入 ${MAX_IMPORTED_SKILLS} 个 Skill，请先删除一些。`);

  const next: StoredSkill = {
    id: `imported:${skill.name}`,
    fileName,
    source,
    references,
    importedAt: new Date().toISOString(),
    ...(previous?.output ? { output: previous.output } : {}),
    ...(origin ? { origin } : {}),
  };
  writeStored([...stored, next]);
  return toEntry(next)!;
}

export function removeImportedSkill(id: string) {
  writeStored(readStored().filter((item) => item.id !== id));
}

export function setImportedSkillOutput(id: string, output: SkillOutputMode) {
  writeStored(readStored().map((item) => (item.id === id ? { ...item, output } : item)));
}

export interface SkillDraft {
  displayName: string;
  description: string;
  output: SkillOutputMode;
  instructions: string;
}

const yamlValue = (value: string) => JSON.stringify(value.replace(/\s+/g, ' ').trim());

/** 把表单内容写成标准的 SKILL.md，导出后给 Agent 也能用 */
export function buildSkillMarkdown(name: string, draft: SkillDraft, version = ''): string {
  return [
    '---',
    `name: ${name}`,
    `display_name: ${yamlValue(draft.displayName)}`,
    `description: ${yamlValue(draft.description || draft.displayName)}`,
    `gzh_output: ${draft.output}`,
    ...(version ? [`version: ${yamlValue(version)}`] : []),
    '---',
    '',
    draft.instructions.trim(),
    '',
  ].join('\n');
}

export function validateSkillDraft(draft: SkillDraft): string | null {
  if (!draft.displayName.trim()) return '请填写 Skill 名称。';
  if ([...draft.displayName.trim()].length > 20) return 'Skill 名称最多 20 个字。';
  if ([...draft.description.trim()].length > 80) return '简介最多 80 个字。';
  if (draft.instructions.trim().length < 10) return '请写清楚要 AI 做什么（至少 10 个字）。';
  if (draft.instructions.length > 20_000) return '指令太长了，最多 2 万字。';
  return null;
}

/** 新建（不传 id）或修改一个 Skill。修改导入的 Skill 时保留它的参考资料。 */
export function saveSkillDraft(draft: SkillDraft, id?: string): SkillEntry {
  const problem = validateSkillDraft(draft);
  if (problem) throw new Error(problem);
  const stored = readStored();
  const existing = id ? stored.find((item) => item.id === id) : undefined;
  if (id && !existing) throw new Error('找不到这个 Skill，可能已被删除。');
  if (!existing && stored.length >= MAX_IMPORTED_SKILLS) throw new Error(`最多保存 ${MAX_IMPORTED_SKILLS} 个 Skill，请先删除一些。`);

  let name = `custom-${Date.now().toString(36)}`;
  let version = '';
  if (existing) {
    try {
      const parsed = parseSkillMarkdown(existing.source);
      name = parsed.name;
      version = parsed.version;
    } catch { /* 原文件坏了就按新建处理名字 */ }
  }
  const next: StoredSkill = {
    id: existing?.id ?? `custom:${name}`,
    fileName: existing?.fileName ?? '手动创建',
    source: buildSkillMarkdown(name, draft, version),
    references: existing?.references ?? [],
    importedAt: existing?.importedAt ?? new Date().toISOString(),
    output: draft.output,
    custom: existing ? existing.custom : true,
  };
  writeStored(existing ? stored.map((item) => (item.id === existing.id ? next : item)) : [...stored, next]);
  return toEntry(next)!;
}

/** 取出 Skill 原文（编辑、导出用） */
export function getSkillSource(id: string): string | undefined {
  return readStored().find((item) => item.id === id)?.source;
}
