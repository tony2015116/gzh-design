/** 备份与恢复的实际读写：IndexedDB + localStorage。规则在 backup.ts。 */
import { exportLibrary, importLibrary, listArticles } from '../library/libraryStore';
import { draftKeys } from '../../services/draftScope';
import { backupFileName, buildBackup, parseBackup, planImport, type BackupFile, type ImportMode, type ImportPlan } from './backup';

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

function download(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导出全部数据并下载，返回统计 */
export async function exportAllData(includeSecrets: boolean): Promise<{ articles: number; versions: number; settings: number; bytes: number }> {
  const { articles, versions } = await exportLibrary();
  const backup = buildBackup({ articles, versions, storage: readStorage() }, { includeSecrets });
  const text = JSON.stringify(backup);
  download(text, backupFileName());
  return { articles: articles.length, versions: versions.length, settings: Object.keys(backup.storage).length, bytes: new Blob([text]).size };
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
