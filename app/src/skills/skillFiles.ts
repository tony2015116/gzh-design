/**
 * Skill 的完整文件夹（脚本、模板、图片……），桌面版存在应用数据目录（src-tauri/src/skill_files.rs），
 * Agent 每轮把它放进工作目录，Skill 里的脚本也能用。网页版没有这些，什么都不做。
 */
import { getLocalSkillBridge } from './localSkill';

export interface SkillFileBytes {
  /** 相对 Skill 文件夹，/ 分隔 */
  path: string;
  data: Uint8Array;
}

/** 本机文件夹整个存一份；失败返回原因（不影响文字部分的导入） */
export async function storeSkillFolder(id: string, dir: string, bridge = getLocalSkillBridge()): Promise<string | null> {
  if (!bridge?.filesFromDir) return null;
  const result = await bridge.filesFromDir(id, dir);
  return result.ok ? null : result.error;
}

/** zip / GitHub 里读出来的全部文件存一份 */
export async function storeSkillFiles(id: string, files: SkillFileBytes[], bridge = getLocalSkillBridge()): Promise<string | null> {
  if (!bridge?.putFiles || !files.length) return null;
  const result = await bridge.putFiles(id, files.map((file) => ({ path: file.path, data: Array.from(file.data) })));
  return result.ok ? null : result.error;
}

/** 读出存好的完整文件夹（备份用）；网页版或没存过返回空 */
export async function readSkillFiles(id: string, bridge = getLocalSkillBridge()): Promise<SkillFileBytes[]> {
  if (!bridge?.getFiles) return [];
  const result = await bridge.getFiles(id);
  return result.ok ? result.data.map((file) => ({ path: file.path, data: Uint8Array.from(file.data) })) : [];
}

/** 同上，但读失败时把原因带出来（备份时要告诉用户哪个 Skill 没放进去） */
export async function readSkillFilesChecked(id: string, bridge = getLocalSkillBridge()): Promise<{ files: SkillFileBytes[]; error?: string }> {
  if (!bridge?.getFiles) return { files: [] };
  try {
    const result = await bridge.getFiles(id);
    return result.ok ? { files: result.data.map((file) => ({ path: file.path, data: Uint8Array.from(file.data) })) } : { files: [], error: result.error };
  } catch (error) {
    return { files: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export async function removeSkillFiles(id: string, bridge = getLocalSkillBridge()): Promise<void> {
  await bridge?.removeFiles?.(id);
}

/** 带脚本的文件（导入时提示「Agent 可以运行」） */
export const SCRIPT_FILE = /\.(py|js|mjs|cjs|ts|sh|bash|ps1|bat|cmd|rb|go)$/i;
