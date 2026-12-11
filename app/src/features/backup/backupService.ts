/** 备份与恢复的实际读写：IndexedDB + localStorage。规则在 backup.ts。 */
import { exportLibrary, importLibrary, listArticles } from '../library/libraryBackend';
import { draftKeys } from '../../services/draftScope';
import { saveFile } from '../../services/saveFile';
import { backupFileName, buildBackup, parseBackup, planImport, referencedImageNames, type BackupFile, type ImportMode, type ImportPlan } from './backup';
import { getLocalImagesBridge, listLocalImages } from '../images/localImages';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** 正文用到的本机 images/ 图片（桌面版）；读不到的跳过，不拦住备份 */
async function readReferencedImages(names: string[]): Promise<Record<string, string>> {
  const bridge = getLocalImagesBridge();
  const images: Record<string, string> = {};
  if (!bridge) return images;
  for (const name of names) {
    const result = await bridge.read(name).catch(() => null);
    if (result?.ok) images[name] = toBase64(result.data.bytes instanceof Uint8Array ? result.data.bytes : new Uint8Array(result.data.bytes));
  }
  return images;
}

function readStorage(): Record<string, string> {
  const entries: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key === null) continue;
    const value = localStorage.getItem(key);
    if (value !== null) entries[key] = value;
  }
  return entries;
}

/** 导出全部数据并下载，返回统计 */
export async function exportAllData(includeSecrets: boolean): Promise<{ articles: number; versions: number; settings: number; images: number; bytes: number } | null> {
  const { articles, versions } = await exportLibrary();
  const images = await readReferencedImages(referencedImageNames(articles, versions));
  const backup = buildBackup({ articles, versions, storage: readStorage(), images }, { includeSecrets });
  const text = JSON.stringify(backup);
  if (await saveFile(text, backupFileName(), 'application/json;charset=utf-8') === 'cancelled') return null;
  return { articles: articles.length, versions: versions.length, settings: Object.keys(backup.storage).length, images: Object.keys(images).length, bytes: new Blob([text]).size };
}

export async function readBackupFile(file: File): Promise<BackupFile> {
  return parseBackup(await file.text());
}

/** 先算出要做什么，给用户确认 */
export async function previewImport(backup: BackupFile, mode: ImportMode): Promise<ImportPlan> {
  return planImport(backup, { articles: await listArticles(), storage: readStorage() }, mode);
}

/**
 * 执行导入：先写文章库（一个事务，失败整体不生效），再写设置。
 * 写完由调用方刷新页面，让各处重新读取。
 */
export async function applyImport(plan: ImportPlan): Promise<void> {
  await importLibrary(plan.articles, plan.versions, plan.clearLibrary);
  // 本机 images/ 图片写回去；已有同名文件的不覆盖（多半就是同一张）
  const bridge = getLocalImagesBridge();
  if (bridge && Object.keys(plan.images).length) {
    const existing = new Set((await listLocalImages(bridge).catch(() => [] as string[])).map((name) => name.toLowerCase()));
    for (const [name, base64] of Object.entries(plan.images)) {
      if (existing.has(name.toLowerCase())) continue;
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      await bridge.write(name, bytes).catch(() => undefined);
    }
  }
  try {
    for (const [key, value] of Object.entries(plan.storage)) localStorage.setItem(key, value);
  } catch {
    throw new Error('文章已经导入，但设置没有全部写进去：本机存储空间不够。可以删掉一些不用的 Skill 后再导入一次。');
  }
  // 页面刷新前，工作台会把编辑区里的正文存回草稿（beforeunload / pagehide），会盖掉刚导入的草稿。
  // 这个监听器装得更晚、跑得更晚，把导入的值再写回去。
  const keys = Object.values(draftKeys());
  const restoreDrafts = () => {
    for (const key of keys) {
      try {
        if (key in plan.storage) localStorage.setItem(key, plan.storage[key]);
        else if (plan.clearLibrary) localStorage.removeItem(key);
      } catch {
        // 刷新前最后一步，失败也只能放过
      }
    }
  };
  window.addEventListener('beforeunload', restoreDrafts);
  window.addEventListener('pagehide', restoreDrafts);
}
