import { useCallback, useState } from 'react';
import type { Article } from './libraryModel';
import { EXPANDED_KEY, canMoveFolder, createFolder, loadFolders, removeFolder, resolveFolderId, saveFolders, type Folder } from './folders';

function loadExpanded(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** 文章栏的文件夹和展开状态；都存在本机 */
export function useLibraryFolders() {
  const [folders, setFolders] = useState<Folder[]>(() => loadFolders());
  const [expanded, setExpandedState] = useState<Set<string>>(loadExpanded);

  const update = useCallback((next: Folder[]) => {
    setFolders(next);
    try { saveFolders(next); } catch { /* 存不下就只在本次生效 */ }
  }, []);

  const setExpanded = useCallback((id: string, open?: boolean) => {
    setExpandedState((current) => {
      const next = new Set(current);
      if (open ?? !next.has(id)) next.add(id); else next.delete(id);
      try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next])); } catch { /* 同上 */ }
      return next;
    });
  }, []);

  const create = (parentId?: string): Folder => {
    const folder = createFolder(folders, parentId);
    update([...folders, folder]);
    if (folder.parentId) setExpanded(folder.parentId, true);
    return folder;
  };

  const rename = (id: string, name: string) => {
    update(folders.map((folder) => (folder.id === id ? { ...folder, name: name.slice(0, 60) } : folder)));
  };

  const move = (id: string, parentId: string | undefined) => {
    if (!canMoveFolder(folders, id, parentId)) return;
    const target = resolveFolderId(folders, parentId);
    update(folders.map((folder) => (folder.id === id ? { ...folder, parentId: target } : folder)));
    if (target) setExpanded(target, true);
  };

  /** 删掉文件夹；返回需要上移一层的文章，由文章库去改 */
  const remove = (id: string, articles: Pick<Article, 'id' | 'folderId'>[]) => {
    const result = removeFolder(folders, articles, id);
    update(result.folders);
    return result;
  };

  return { folders, expanded, setExpanded, create, rename, move, remove };
}
