/**
 * 文章库的文件夹（参考 Mars 左侧的目录树）。
 *
 * 文件夹本身很小，存在 localStorage（备份时跟着其他设置一起导出）；
 * 文章属于哪个文件夹记在文章自己的 folderId 上。找不到的文件夹一律当作放在最外层，
 * 所以删文件夹、导入备份都不会让文章「消失」。
 */
import { countVersionChars, newId, type Article } from './libraryModel';

export interface Folder {
  id: string;
  name: string;
  /** 上一级文件夹；没有就是最外层 */
  parentId?: string;
  createdAt: number;
}

export const FOLDERS_KEY = 'gzh_library_folders';
export const EXPANDED_KEY = 'gzh_library_expanded';
export const DEFAULT_FOLDER_NAME = '新建文件夹';

export function loadFolders(storage: Pick<Storage, 'getItem'> = localStorage): Folder[] {
  try {
    const parsed = JSON.parse(storage.getItem(FOLDERS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Folder => item && typeof item.id === 'string' && typeof item.name === 'string')
      .map((item) => ({ id: item.id, name: item.name.slice(0, 60), parentId: typeof item.parentId === 'string' ? item.parentId : undefined, createdAt: Number(item.createdAt) || 0 }));
  } catch {
    return [];
  }
}

export function saveFolders(folders: Folder[], storage: Pick<Storage, 'setItem'> = localStorage) {
  storage.setItem(FOLDERS_KEY, JSON.stringify(folders));
}

/** 同一层里不重名：新建文件夹、新建文件夹 2、新建文件夹 3… */
export function uniqueFolderName(name: string, siblings: string[]): string {
  const base = name.trim() || DEFAULT_FOLDER_NAME;
  if (!siblings.includes(base)) return base;
  for (let i = 2; ; i += 1) {
    const candidate = `${base} ${i}`;
    if (!siblings.includes(candidate)) return candidate;
  }
}

/** 文件夹 id 有效就原样返回，否则当作最外层 */
export function resolveFolderId(folders: Folder[], id: string | undefined): string | undefined {
  return id && folders.some((folder) => folder.id === id) ? id : undefined;
}

export function createFolder(folders: Folder[], parentId?: string, name = DEFAULT_FOLDER_NAME, now = Date.now()): Folder {
  const parent = resolveFolderId(folders, parentId);
  const siblings = folders.filter((folder) => folder.parentId === parent).map((folder) => folder.name);
  return { id: newId('f'), name: uniqueFolderName(name, siblings), parentId: parent, createdAt: now };
}

/** id 自己加上它下面的全部文件夹 */
export function folderAndDescendants(folders: Folder[], id: string): Set<string> {
  const result = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId && result.has(folder.parentId) && !result.has(folder.id)) { result.add(folder.id); grew = true; }
    }
  }
  return result;
}

/** 能不能把文件夹挪进 target（不能挪进自己或自己的子文件夹） */
export function canMoveFolder(folders: Folder[], id: string, target: string | undefined): boolean {
  if (!target) return true;
  return !folderAndDescendants(folders, id).has(target);
}

/**
 * 删除文件夹：里面的文章和子文件夹都上移一层，不删任何文章。
 * 返回新的文件夹列表，以及需要改 folderId 的文章。
 */
export function removeFolder(folders: Folder[], articles: Pick<Article, 'id' | 'folderId'>[], id: string) {
  const target = folders.find((folder) => folder.id === id);
  if (!target) return { folders, moves: [] as Array<{ id: string; folderId: string | undefined }> };
  const parentId = resolveFolderId(folders, target.parentId);
  const next = folders.filter((folder) => folder.id !== id).map((folder) => (folder.parentId === id ? { ...folder, parentId } : folder));
  const moves = articles.filter((article) => article.folderId === id).map((article) => ({ id: article.id, folderId: parentId }));
  return { folders: next, moves };
}

export type TreeNode =
  | { kind: 'folder'; folder: Folder; depth: number; count: number; expanded: boolean }
  | { kind: 'article'; article: Article; depth: number };

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('zh-Hans-CN', { numeric: true }) : undefined;
const byName = (a: Folder, b: Folder) => (collator ? collator.compare(a.name, b.name) : a.name.localeCompare(b.name));

/**
 * 把文件夹和文章摊平成一行一行（展开的文件夹才列出里面的东西）。
 * 每一层：文件夹在前（按名字），文章在后（最近编辑的在前）。
 * query 不为空时只列出匹配的文章，并且自动展开它们所在的文件夹。
 */
/** keep：按状态筛选时只留下这些文章（文件夹只显示有符合的、并自动展开） */
export function buildTree(folders: Folder[], articles: Article[], expanded: Set<string>, query = '', keep?: (article: Article) => boolean): TreeNode[] {
  const q = query.trim().toLowerCase();
  const narrowing = Boolean(q || keep);
  const matches = (article: Article) => (!q || article.title.toLowerCase().includes(q) || article.markdown.toLowerCase().includes(q)) && (!keep || keep(article));
  const folderOf = (article: Article) => resolveFolderId(folders, article.folderId);

  // 每个文件夹里（含子文件夹）有几篇（匹配的）文章
  const counts = new Map<string, number>();
  for (const article of articles) {
    if (!matches(article)) continue;
    let id = folderOf(article);
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      seen.add(id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
      id = resolveFolderId(folders, folders.find((folder) => folder.id === id)?.parentId);
    }
  }

  const rows: TreeNode[] = [];
  const visit = (parentId: string | undefined, depth: number, trail: Set<string>) => {
    const childFolders = folders.filter((folder) => resolveFolderId(folders, folder.parentId) === parentId && !trail.has(folder.id)).sort(byName);
    for (const folder of childFolders) {
      const count = counts.get(folder.id) ?? 0;
      if (narrowing && !count) continue;
      const open = narrowing ? true : expanded.has(folder.id);
      rows.push({ kind: 'folder', folder, depth, count, expanded: open });
      if (open) visit(folder.id, depth + 1, new Set([...trail, folder.id]));
    }
    articles
      .filter((article) => folderOf(article) === parentId && matches(article))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .forEach((article) => rows.push({ kind: 'article', article, depth }));
  };
  visit(undefined, 0, new Set());
  return rows;
}

/** 列表里显示的字数：873 字 / 2.7k 字 / 12k 字 */
export function formatCount(markdown: string): string {
  const count = countVersionChars(markdown);
  if (count < 1000) return `${count} 字`;
  if (count < 10000) return `${(Math.round(count / 100) / 10).toString()}k 字`;
  return `${Math.round(count / 1000)}k 字`;
}
