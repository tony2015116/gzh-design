/**
 * 备份与恢复的实际读写：文章库、localStorage、本机图片、Skill 文件夹。规则（纯函数）在 backup.ts。
 *
 * 原则：不悄悄失败。
 * - 导出时读不到的图片、Skill 逐条记下，告诉用户哪些没进备份；
 * - 导入前先自动留底（snapshots.ts），留底没存成就不导入；
 * - 导入时每一步的成败都记进报告，最后对一遍账；用户看完报告再刷新页面。
 */
import { exportLibrary, importLibrary, listArticles } from '../library/libraryBackend';
import { CURRENT_KEY } from '../library/useArticleLibrary';
import { draftKeys } from '../../services/draftScope';
import { saveFile } from '../../services/saveFile';
import {
  backupFileName, buildBackup, imageUsers, parseBackup, planImageImport, planImport, referencedImageNames, renameImageRefs,
  type BackupFile, type ImportMode, type ImportPlan, type SkillFilesMap,
} from './backup';
import { getLocalImagesBridge, listLocalImages } from '../images/localImages';
import { readSkillFilesChecked, removeSkillFiles, storeSkillFiles } from '../../skills/skillFiles';
import { getLocalSkillBridge } from '../../skills/localSkill';
import { getWorkspace, getWorkspaceBridge, openWorkspace } from '../workspace/workspaceLibrary';
import { SNAPSHOT_BOOKKEEPING_KEYS, addedByImport, readSnapshot, rememberAddedByImport, saveSnapshot, snapshotName } from './snapshots';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const fromBase64 = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** 底层报错换成看得懂的话 */
export function friendlyReason(raw: string): string {
  if (/not found|no such file|os error 2\b|找不到|不存在/i.test(raw)) return '文件不在了（可能被删掉或挪走了）';
  if (/permission|denied|os error 13\b|拒绝/i.test(raw)) return '没有权限读写';
  if (/no space|os error 28\b|quota|磁盘/i.test(raw)) return '磁盘空间不够';
  return raw || '原因不明';
}

/* ---------------- 导出 ---------------- */

/** 没放进备份的东西 */
export interface MissingItem {
  kind: 'image' | 'skill';
  name: string;
  reason: string;
  /** 图片：用到它的文章 */
  usedBy: string[];
}

type SkillEntry = { id: string; name: string };
function importedSkills(storage: Record<string, string>): SkillEntry[] {
  try {
    const list = JSON.parse(storage.luobo_imported_skills_v1 || '[]');
    return Array.isArray(list)
      ? list.filter((item) => typeof item?.id === 'string').map((item) => ({ id: item.id as string, name: typeof item.name === 'string' && item.name ? item.name : item.id }))
      : [];
  } catch {
    return [];
  }
}

/** 正文用到的本机 images/ 图片（桌面版）；读不到的记下原因 */
async function readReferencedImages(articles: BackupFile['articles'], versions: BackupFile['versions']): Promise<{ images: Record<string, string>; missing: MissingItem[] }> {
  const bridge = getLocalImagesBridge();
  const images: Record<string, string> = {};
  const missing: MissingItem[] = [];
  if (!bridge) return { images, missing };
  const users = imageUsers(articles, versions);
  for (const name of referencedImageNames(articles, versions)) {
    try {
      const result = await bridge.read(name);
      if (result.ok) images[name] = toBase64(result.data.bytes instanceof Uint8Array ? result.data.bytes : new Uint8Array(result.data.bytes));
      else missing.push({ kind: 'image', name, reason: friendlyReason(result.error), usedBy: users.get(name) ?? [] });
    } catch (error) {
      missing.push({ kind: 'image', name, reason: friendlyReason(messageOf(error)), usedBy: users.get(name) ?? [] });
    }
  }
  return { images, missing };
}

/** 导入过的 Skill 的完整文件夹（桌面版）；读失败的记下原因（本来就只有文字、没有文件夹的不算） */
async function readAllSkillFiles(storage: Record<string, string>): Promise<{ skillFiles: SkillFilesMap; missing: MissingItem[] }> {
  const skillFiles: SkillFilesMap = {};
  const missing: MissingItem[] = [];
  for (const skill of importedSkills(storage)) {
    const { files, error } = await readSkillFilesChecked(skill.id);
    if (error) missing.push({ kind: 'skill', name: skill.name, reason: friendlyReason(error), usedBy: [] });
    else if (files.length) skillFiles[skill.id] = Object.fromEntries(files.map((file) => [file.path, toBase64(file.data)]));
  }
  return { skillFiles, missing };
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

export interface ExportStats { articles: number; versions: number; settings: number; images: number; skills: number; bytes: number; missing: MissingItem[] }

/** 导出全部数据并下载，返回统计（含没放进去的） */
export async function exportAllData(includeSecrets: boolean): Promise<ExportStats | null> {
  const { articles, versions } = await exportLibrary();
  const { images, missing: missingImages } = await readReferencedImages(articles, versions);
  const storage = readStorage();
  const { skillFiles, missing: missingSkills } = await readAllSkillFiles(storage);
  const backup = buildBackup({ articles, versions, storage, images, skillFiles }, { includeSecrets });
  const text = JSON.stringify(backup);
  if (await saveFile(text, backupFileName(), 'application/json;charset=utf-8') === 'cancelled') return null;
  return { articles: articles.length, versions: versions.length, settings: Object.keys(backup.storage).length, images: Object.keys(images).length, skills: Object.keys(skillFiles).length, bytes: new Blob([text]).size, missing: [...missingImages, ...missingSkills] };
}

export async function readBackupFile(file: File): Promise<BackupFile> {
  return parseBackup(await file.text());
}

/* ---------------- 导入前留底 ---------------- */

/** 把现在的全部数据存一份（含密钥：只存在本机，撤销时要原样还回去）；返回留底名字 */
export async function takeSnapshot(): Promise<string> {
  const { articles, versions } = await exportLibrary();
  const storage = readStorage();
  const { skillFiles } = await readAllSkillFiles(storage);
  const backup: BackupFile = buildBackup({ articles, versions, storage, skillFiles }, { includeSecrets: true });
  const dir = getWorkspace()?.dir;
  if (dir) backup.snapshot = { workspaceDir: dir };
  const name = snapshotName();
  await saveSnapshot(name, JSON.stringify(backup));
  return name;
}

/* ---------------- 导入 ---------------- */

/** 先算出要做什么，给用户确认；有本机图片时顺便比一比同名的是不是同一张 */
export async function previewImport(backup: BackupFile, mode: ImportMode): Promise<ImportPlan> {
  const plan = planImport(backup, { articles: await listArticles(), storage: readStorage() }, mode);
  const incoming = Object.keys(plan.images);
  const bridge = getLocalImagesBridge();
  if (!incoming.length || !bridge) return plan;
  // 恢复到新文件夹：图片会写进新文件夹自己的 images/，那里是空的
  const localNames = mode === 'newFolder' ? [] : await listLocalImages(bridge).catch(() => [] as string[]);
  const localLower = new Map(localNames.map((name) => [name.toLowerCase(), name]));
  const same = new Set<string>();
  for (const name of incoming) {
    const localName = localLower.get(name.toLowerCase());
    if (!localName) continue;
    const result = await bridge.read(localName).catch(() => null);
    if (!result?.ok) continue; // 读不出来就当作不一样，换名字存，不覆盖
    const bytes = result.data.bytes instanceof Uint8Array ? result.data.bytes : new Uint8Array(result.data.bytes);
    if (toBase64(bytes) === plan.images[name]) same.add(name);
  }
  return { ...plan, imagePlan: planImageImport(incoming, localNames, same) };
}

export interface ImportReport {
  /** 导入前留的底 */
  snapshot: string;
  articles: { added: number; updated: number; keptLocal: number; failed: Array<{ title: string; reason: string }> };
  versions: number;
  settings: { written: number; error?: string };
  images: { written: number; same: number; renamed: Array<{ from: string; to: string }>; failed: Array<{ name: string; reason: string }> };
  skills: { written: number; failed: Array<{ name: string; reason: string }> };
  /** 对账：应该有多少，实际有多少 */
  check: { expected: { articles: number; images: number; skills: number }; actual: { articles: number; images: number; skills: number } };
  /** 是否换到了新的工作区文件夹 */
  newFolder?: string;
}

export const reportHasProblems = (report: ImportReport) => Boolean(
  report.articles.failed.length || report.images.failed.length || report.skills.failed.length || report.settings.error
  || report.check.actual.articles < report.check.expected.articles
  || report.check.actual.images < report.check.expected.images
  || report.check.actual.skills < report.check.expected.skills,
);

/** 页面刷新前，工作台会把编辑区的正文存回草稿，会盖掉刚导入的草稿：装一个更晚的监听器再写回去 */
function keepDraftsThroughReload(storage: Record<string, string>, clearMissing: boolean) {
  const keys = Object.values(draftKeys());
  const restoreDrafts = () => {
    for (const key of keys) {
      try {
        if (key in storage) localStorage.setItem(key, storage[key]);
        else if (clearMissing) localStorage.removeItem(key);
      } catch {
        // 刷新前最后一步，失败也只能放过
      }
    }
  };
  window.addEventListener('beforeunload', restoreDrafts);
  window.addEventListener('pagehide', restoreDrafts);
}

/**
 * 执行导入，返回报告。调用方让用户看完报告再刷新页面。
 * @param newFolder mode 是 newFolder 时：用户选好的空文件夹
 */
export async function applyImport(plan: ImportPlan, options: { newFolder?: string } = {}): Promise<ImportReport> {
  let snapshot: string;
  try {
    snapshot = await takeSnapshot();
  } catch (error) {
    throw new Error(`导入前的留底没存成（${friendlyReason(messageOf(error))}），为了安全，这次没有导入。`);
  }

  if (options.newFolder) await openWorkspace(options.newFolder);
  const localIds = new Set((await listArticles()).map((article) => article.id));

  // 1. 图片先写：同名不同内容的换了名字，正文要跟着改
  const report: ImportReport = {
    snapshot,
    articles: { added: plan.summary.added, updated: plan.summary.updated, keptLocal: plan.summary.keptLocal, failed: [] },
    versions: plan.versions.length,
    settings: { written: 0 },
    images: { written: 0, same: 0, renamed: [], failed: [] },
    skills: { written: 0, failed: [] },
    check: { expected: { articles: plan.articles.length, images: 0, skills: Object.keys(plan.skillFiles).length }, actual: { articles: 0, images: 0, skills: 0 } },
    ...(options.newFolder ? { newFolder: options.newFolder } : {}),
  };
  const renames: Record<string, string> = {};
  const expectImages: string[] = [];
  const bridge = getLocalImagesBridge();
  if (bridge && Object.keys(plan.images).length) {
    const imagePlan = plan.imagePlan ?? planImageImport(Object.keys(plan.images), await listLocalImages(bridge).catch(() => [] as string[]), new Set());
    report.images.same = imagePlan.same.length;
    expectImages.push(...imagePlan.same);
    for (const name of [...imagePlan.add, ...Object.keys(imagePlan.rename)]) {
      const wanted = imagePlan.rename[name] ?? name;
      try {
        const result = await bridge.write(wanted, fromBase64(plan.images[name]));
        if (!result.ok) throw new Error(result.error);
        report.images.written++;
        expectImages.push(result.data);
        // 桌面端重名时会自己加序号：以实际写下的名字为准
        if (result.data !== name) { renames[name] = result.data; report.images.renamed.push({ from: name, to: result.data }); }
      } catch (error) {
        report.images.failed.push({ name, reason: friendlyReason(messageOf(error)) });
      }
    }
  }
  else if (!bridge) {
    // 网页版存不了本机图片：如实列出来，别当没这回事
    for (const name of Object.keys(plan.images)) report.images.failed.push({ name, reason: '网页版不能存本机图片，请在桌面版里导入' });
  }
  report.check.expected.images = Object.keys(plan.images).length;

  // 2. 文章
  const articles = plan.articles.map((article) => ({ ...article, markdown: renameImageRefs(article.markdown, renames) }));
  const versions = plan.versions.map((version) => ({ ...version, markdown: renameImageRefs(version.markdown, renames) }));
  const failed = await importLibrary(articles, versions, plan.clearLibrary);
  report.articles.failed = failed.map(({ title, reason }) => ({ title, reason }));

  // 3. Skill 的完整文件夹（网页版没有）
  const skillNames = new Map(importedSkills(plan.storage).map((skill) => [skill.id, skill.name]));
  const canStoreSkills = Boolean(getLocalSkillBridge()?.putFiles);
  for (const [id, files] of Object.entries(plan.skillFiles)) {
    if (!canStoreSkills) { report.skills.failed.push({ name: skillNames.get(id) ?? id, reason: '网页版不能存 Skill 的完整文件夹（脚本、模板），文字部分已导入' }); continue; }
    try {
      const error = await storeSkillFiles(id, Object.entries(files).map(([path, base64]) => ({ path, data: fromBase64(base64) })));
      if (error) throw new Error(error);
      report.skills.written++;
    } catch (error) {
      report.skills.failed.push({ name: skillNames.get(id) ?? id, reason: friendlyReason(messageOf(error)) });
    }
  }

  // 4. 设置
  try {
    for (const [key, value] of Object.entries(plan.storage)) {
      if (SNAPSHOT_BOOKKEEPING_KEYS.includes(key)) continue;
      localStorage.setItem(key, value);
      report.settings.written++;
    }
  } catch {
    report.settings.error = '本机存储空间不够，设置没有全部写进去。可以删掉一些不用的 Skill 后再导入一次。';
  }
  rememberAddedByImport(snapshot, plan.articles.map((article) => article.id).filter((id) => !localIds.has(id)));

  // 「上次打开的文章」要是一篇现在真的在的，编辑器草稿也要是它的正文；
  // 否则重新载入时会把旧草稿当成一篇新文章存进来（换到新文件夹时最容易碰到）
  const drafts = draftKeys();
  const library = await listArticles().catch(() => []);
  const currentId = localStorage.getItem(CURRENT_KEY);
  const current = library.find((article) => article.id === currentId);
  const open = current ?? [...library].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const draftStorage = { ...plan.storage };
  if (open && !current) {
    try { localStorage.setItem(CURRENT_KEY, open.id); } catch { /* 存不下就算了：最坏是多一篇 */ }
    draftStorage[drafts.draft] = open.markdown;
    delete draftStorage[drafts.undo];
  }

  // 5. 对账：重新读一遍，看东西是不是真的在
  const nowIds = new Set((await listArticles().catch(() => [])).map((article) => article.id));
  report.check.actual.articles = plan.articles.filter((article) => nowIds.has(article.id)).length;
  if (bridge && expectImages.length) {
    const present = new Set((await listLocalImages(bridge).catch(() => [] as string[])).map((name) => name.toLowerCase()));
    report.check.actual.images = expectImages.filter((name) => present.has(name.toLowerCase())).length;
  }
  for (const id of Object.keys(plan.skillFiles)) {
    const { files } = await readSkillFilesChecked(id);
    if (files.length) report.check.actual.skills++;
  }

  keepDraftsThroughReload(draftStorage, plan.clearLibrary || !current);
  return report;
}

/* ---------------- 从留底恢复 ---------------- */

export interface RestoreResult { failed: Array<{ title: string; reason: string }>; switchedBack?: string }

/**
 * 回到某份留底时的样子：
 * - 留底时在另一个工作区（那次是「恢复到新的空文件夹」）：切回原来的文件夹，新文件夹不动；
 * - 同一个工作区：留底里的文章改回原样，那次导入新增的文章移到回收站；
 * - 网页版：文章库整个换回留底。
 * 设置整个换回留底；Skill 文件夹按留底写回。之后由调用方刷新页面。
 */
export async function restoreSnapshot(name: string): Promise<RestoreResult> {
  const backup = parseBackup(await readSnapshot(name));
  const result: RestoreResult = { failed: [] };
  const workspace = getWorkspace();
  const dir = backup.snapshot?.workspaceDir;
  if (workspace && dir && dir !== workspace.dir) {
    const bridge = getWorkspaceBridge();
    if (!bridge) throw new Error('只有桌面版能切换工作区。');
    const opened = await bridge.open(dir);
    if (!opened.ok) throw new Error(`回不到原来的文件夹：${opened.error}`);
    result.switchedBack = dir;
  } else if (workspace) {
    result.failed = (await importLibrary(backup.articles, backup.versions, false)).map(({ title, reason }) => ({ title, reason }));
    const keep = new Set(backup.articles.map((article) => article.id));
    for (const id of addedByImport(name)) {
      if (keep.has(id)) continue;
      await workspace.deleteArticle(id).catch((error) => result.failed.push({ title: id, reason: `没能移到回收站：${messageOf(error)}` }));
    }
  } else {
    await importLibrary(backup.articles, backup.versions, true);
  }

  const before = importedSkills(readStorage()).map((skill) => skill.id);
  const kept = new Set(importedSkills(backup.storage).map((skill) => skill.id));
  for (const id of before) if (!kept.has(id)) await removeSkillFiles(id).catch(() => undefined);
  for (const [id, files] of Object.entries(backup.skillFiles ?? {})) {
    await storeSkillFiles(id, Object.entries(files).map(([path, base64]) => ({ path, data: fromBase64(base64) }))).catch(() => null);
  }

  const bookkeeping = Object.fromEntries(SNAPSHOT_BOOKKEEPING_KEYS.map((key) => [key, localStorage.getItem(key)]));
  for (const key of Object.keys(readStorage())) if (!(key in backup.storage) && !SNAPSHOT_BOOKKEEPING_KEYS.includes(key)) localStorage.removeItem(key);
  try {
    for (const [key, value] of Object.entries(backup.storage)) if (!SNAPSHOT_BOOKKEEPING_KEYS.includes(key)) localStorage.setItem(key, value);
  } catch {
    throw new Error('文章已经换回去了，但设置没有全部写回：本机存储空间不够。');
  }
  for (const [key, value] of Object.entries(bookkeeping)) if (value !== null) localStorage.setItem(key, value);
  keepDraftsThroughReload(backup.storage, true);
  return result;
}
