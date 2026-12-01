// Skill 注册表：内置 Skill 直接打包仓库 skills/ 目录下的 SKILL.md（与给 Agent 用的是同一份文件），
// 用户导入的 Skill 存在本机 localStorage。
import humanizeSource from '../../../skills/gzh-humanize/SKILL.md?raw';
import headlineSource from '../../../skills/gzh-headline/SKILL.md?raw';
import digestSource from '../../../skills/gzh-digest/SKILL.md?raw';
import { parseSkillMarkdown, type ParsedSkill, type SkillOutputMode, type SkillReference } from './skillFormat';
import { readSkillZip } from './skillZip';

export interface SkillEntry {
  id: string;
  builtin: boolean;
  skill: ParsedSkill;
  /** 实际使用的结果形式：内置和声明了 gzh_output 的取声明值，其余可由用户切换 */
  output: SkillOutputMode;
  references: SkillReference[];
  importedAt?: string;
  fileName?: string;
}

interface StoredSkill {
  id: string;
  fileName: string;
  source: string;
  references: SkillReference[];
  importedAt: string;
  output?: SkillOutputMode;
}

export const IMPORTED_SKILLS_KEY = 'luobo_imported_skills_v1';
export const MAX_IMPORTED_SKILLS = 20;
const MAX_SKILL_CHARS = 300_000;

export const BUILTIN_SKILL_IDS = {
  humanize: 'builtin:gzh-humanize',
  headline: 'builtin:gzh-headline',
  digest: 'builtin:gzh-digest',
} as const;

const BUILTIN_SKILLS: SkillEntry[] = [
  [BUILTIN_SKILL_IDS.humanize, humanizeSource],
  [BUILTIN_SKILL_IDS.headline, headlineSource],
  [BUILTIN_SKILL_IDS.digest, digestSource],
].map(([id, source]) => {
  const skill = parseSkillMarkdown(source);
  return { id, builtin: true, skill, output: skill.output, references: [] };
});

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
    const output = skill.outputDeclared ? skill.output : (stored.output || 'panel');
    return { id: stored.id, builtin: false, skill, output, references: stored.references || [], importedAt: stored.importedAt, fileName: stored.fileName };
  } catch {
    return null;
  }
}

export function listSkills(): SkillEntry[] {
  return [...BUILTIN_SKILLS, ...readStored().map(toEntry).filter((entry): entry is SkillEntry => entry !== null)];
}

export function getSkill(id: string): SkillEntry | undefined {
  return listSkills().find((entry) => entry.id === id);
}

/** 导入 SKILL.md，或打包成 .zip / .skill 的 Skill 文件夹；同名 Skill 会被覆盖 */
export async function importSkillFile(file: File): Promise<SkillEntry> {
  const lower = file.name.toLowerCase();
  let source: string;
  let references: SkillReference[] = [];
  if (lower.endsWith('.zip') || lower.endsWith('.skill')) {
    const zipped = await readSkillZip(await file.arrayBuffer());
    source = zipped.skillMarkdown;
    references = zipped.references;
  } else if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    source = await file.text();
  } else {
    throw new Error('请选择 SKILL.md，或打包好的 .zip / .skill 文件。');
  }

  const skill = parseSkillMarkdown(source);
  const size = source.length + references.reduce((sum, reference) => sum + reference.text.length, 0);
  if (size > MAX_SKILL_CHARS) {
    // 资料太多时只保留 SKILL.md 本身，提示词仍然可用
    references = [];
  }
  if (BUILTIN_SKILLS.some((entry) => entry.skill.name === skill.name)) {
    throw new Error(`「${skill.displayName}」是内置 Skill，不需要导入。`);
  }

  const stored = readStored().filter((item) => {
    try { return parseSkillMarkdown(item.source).name !== skill.name; } catch { return false; }
  });
  if (stored.length >= MAX_IMPORTED_SKILLS) throw new Error(`最多导入 ${MAX_IMPORTED_SKILLS} 个 Skill，请先删除一些。`);

  const next: StoredSkill = {
    id: `imported:${skill.name}`,
    fileName: file.name,
    source,
    references,
    importedAt: new Date().toISOString(),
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
