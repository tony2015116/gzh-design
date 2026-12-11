/**
 * 一键搬家：浏览器数据库里的文章（老版本）→ 工作区文件夹里的 .md 文件。
 *
 * - 文件夹结构照搬（文件夹变成真实的文件夹），文章按标题起文件名，重名加序号。
 * - 文章 id 不变：上次打开的是哪篇、推送信息、历史版本都接得上。
 * - 老版本存在应用数据目录里的 images/ 复制进工作区的 images/（同名不覆盖）。
 * - 数据库里的原件不删：确认没问题以后，作者可以在「设置 → 数据」里清掉。
 */
import * as idb from '../library/libraryStore';
import { loadFolders } from '../library/folders';
import type { ArticleVersion } from '../library/libraryModel';
import { fileNameFor, folderPaths, parseState, type WorkspaceBridge } from './workspaceModel';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export const MIGRATED_KEY = 'gzh_workspace_migrated';

/** 数据库里还有几篇文章（决定要不要提供搬家） */
export async function countLegacyArticles(): Promise<number> {
  try { return (await idb.listArticles()).length; } catch { return 0; }
}

export interface MigrationResult {
  articles: number;
  folders: number;
  versions: number;
  images: number;
}

export async function migrateToWorkspace(dir: string, bridge: WorkspaceBridge, onProgress?: (done: number, total: number) => void): Promise<MigrationResult> {
  const { articles, versions } = await idb.exportLibrary();
  const folders = loadFolders();
  const paths = folderPaths(folders);

  // 文件夹：已经存在的同名文件夹直接用，不另建「名字 2」
  const existing = new Set((await unwrap(bridge.load(dir)).catch(() => ({ dirs: [] as string[] }))).dirs.map((path) => path.toLowerCase()));
  const sorted = [...new Set(paths.values())].sort((a, b) => a.split('/').length - b.split('/').length);
  for (const path of sorted) {
    if (existing.has(path.toLowerCase())) continue;
    const slash = path.lastIndexOf('/');
    const created = await unwrap(bridge.mkdir(dir, slash < 0 ? '' : path.slice(0, slash), path.slice(slash + 1)));
    existing.add(created.toLowerCase());
  }

  // 文章：按原来的 id 记进这个工作区的对照表
  const state = parseState(await unwrap(bridge.dataRead(dir, 'state')).catch(() => null));
  let done = 0;
  for (const article of articles) {
    const folder = article.folderId ? paths.get(article.folderId) ?? '' : '';
    const created = await unwrap(bridge.create(dir, folder, fileNameFor(article.title), article.markdown));
    state.articles[article.id] = { path: created.path, meta: article.meta ?? {}, titleLocked: article.titleLocked !== false, createdAt: article.createdAt };
    onProgress?.(++done, articles.length);
  }
  await unwrap(bridge.dataWrite(dir, 'state', JSON.stringify(state)));

  // 历史版本
  const byArticle = new Map<string, ArticleVersion[]>();
  for (const version of versions) {
    const list = byArticle.get(version.articleId) ?? [];
    list.push(version);
    byArticle.set(version.articleId, list);
  }
  for (const [id, list] of byArticle) {
    if (!state.articles[id]) continue;
    await unwrap(bridge.dataWrite(dir, `versions/${id}`, JSON.stringify(list.sort((a, b) => b.savedAt - a.savedAt))));
  }

  const images = await unwrap(bridge.migrateImages(dir)).catch(() => 0);
  try { localStorage.setItem(MIGRATED_KEY, dir); } catch { /* 只是记一下 */ }
  return { articles: articles.length, folders: sorted.length, versions: versions.length, images };
}
