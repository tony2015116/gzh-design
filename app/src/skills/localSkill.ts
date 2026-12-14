/**
 * 从本机文件夹导入 Skill（桌面版）。
 *
 * 很多 AI 工具把 Skill 装在 ~/.agents/skills（Magpie 的 Library、`npx skills add` 都写这里），
 * 另外常见的还有 ~/.claude/skills、~/.codex/skills。桌面端扫描这些文件夹（src-tauri/src/skills.rs），
 * 读出 SKILL.md 和同文件夹的文字资料；这里解析、导入，并记下来源以便以后「更新」。
 *
 * 导入时 SKILL.md 和文字资料存进 Skill 列表，整个文件夹（含脚本）另存一份（skillFiles.ts），
 * Agent 运行时连脚本一起用。
 */
import { parseSkillMarkdown, type ParsedSkill, type SkillReference } from './skillFormat';
import { TEXT_EXTENSIONS } from './skillZip';
import { saveImportedSkill, type SkillEntry } from './registry';
import { storeSkillFolder } from './skillFiles';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** 桌面端扫描到的一个 Skill（还没解析） */
export interface RawLocalSkill {
  dir: string;
  root: string;
  source: string;
  references: SkillReference[];
  hasScripts: boolean;
}

export interface LocalSkillBridge {
  defaultDirs(): Promise<Result<string[]>>;
  pickDir(): Promise<Result<string | null>>;
  scan(dirs: string[]): Promise<Result<RawLocalSkill[]>>;
  /** 完整的 Skill 文件夹（src-tauri/src/skill_files.rs） */
  filesFromDir?(id: string, src: string): Promise<Result<void>>;
  putFiles?(id: string, files: Array<{ path: string; data: number[] }>): Promise<Result<void>>;
  removeFiles?(id: string): Promise<Result<void>>;
  /** 读出存好的完整文件夹（备份用） */
  getFiles?(id: string): Promise<Result<Array<{ path: string; data: number[] }>>>;
}

export interface LocalSkill extends RawLocalSkill {
  skill: ParsedSkill;
}

export function getLocalSkillBridge(): LocalSkillBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.skills ?? null : null;
}

async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export const LOCAL_ORIGIN = 'local:';
export const localOrigin = (dir: string) => `${LOCAL_ORIGIN}${dir}`;
export const isLocalOrigin = (origin?: string) => Boolean(origin?.startsWith(LOCAL_ORIGIN));
/** 文件夹名（路径最后一段），列表里显示用 */
export const folderName = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;

/** 解析扫描结果：SKILL.md 格式不对的跳过；同名的只留第一个（几个目录里装了同一个 Skill） */
export function parseLocalSkills(raw: RawLocalSkill[]): LocalSkill[] {
  const seen = new Set<string>();
  const out: LocalSkill[] = [];
  for (const item of raw) {
    let skill: ParsedSkill;
    try { skill = parseSkillMarkdown(item.source); } catch { continue; }
    if (seen.has(skill.name)) continue;
    seen.add(skill.name);
    out.push({ ...item, references: item.references.filter((ref) => TEXT_EXTENSIONS.test(ref.path)), skill });
  }
  return out.sort((a, b) => a.skill.displayName.localeCompare(b.skill.displayName));
}

export async function defaultSkillDirs(bridge = getLocalSkillBridge()): Promise<string[]> {
  return bridge ? unwrap(bridge.defaultDirs()) : [];
}

export async function pickSkillDir(bridge = getLocalSkillBridge()): Promise<string | null> {
  if (!bridge) throw new Error('只有桌面版能读本机文件夹。');
  return unwrap(bridge.pickDir());
}

export async function findLocalSkills(dirs: string[], bridge = getLocalSkillBridge()): Promise<LocalSkill[]> {
  if (!bridge) throw new Error('只有桌面版能读本机文件夹。');
  return parseLocalSkills(await unwrap(bridge.scan(dirs)));
}

/** 导入选中的几个：文字部分进 Skill 列表，整个文件夹（含脚本）另存一份给 Agent 用 */
export async function importLocalSkills(items: LocalSkill[], bridge = getLocalSkillBridge()): Promise<SkillEntry[]> {
  const entries: SkillEntry[] = [];
  for (const item of items) {
    const entry = saveImportedSkill(item.source, item.references, folderName(item.dir), localOrigin(item.dir));
    await storeSkillFolder(entry.id, item.dir, bridge);
    entries.push(entry);
  }
  return entries;
}

/** 按记下的本机文件夹重新读一遍 */
export async function updateLocalSkill(entry: Pick<SkillEntry, 'origin' | 'skill'>, bridge = getLocalSkillBridge()): Promise<SkillEntry> {
  if (!entry.origin || !isLocalOrigin(entry.origin)) throw new Error('这个 Skill 不是从本机导入的。');
  const dir = entry.origin.slice(LOCAL_ORIGIN.length);
  const found = await findLocalSkills([dir], bridge);
  const match = found.find((item) => item.skill.name === entry.skill.name) ?? (found.length === 1 ? found[0] : undefined);
  if (!match) throw new Error(`原来的文件夹里找不到这个 Skill 了：${dir}`);
  return (await importLocalSkills([match], bridge))[0];
}
