import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Article } from './libraryModel';
import { DEFAULT_FOLDER_NAME, EXPANDED_KEY, canMoveFolder, createFolder, loadFolders, removeFolder, resolveFolderId, saveFolders, uniqueFolderName, type Folder } from './folders';
import { getWorkspace } from '../workspace/workspaceLibrary';

function loadExpanded(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(EXPANDED_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

const noop = () => () => {};

/**
 * 文章栏的文件夹和展开状态。
 * 打开了工作区（桌面版）时文件夹就是硬盘上的真实文件夹，增删改挪都直接落到硬盘；
 * 否则是存在本机浏览器里的一份列表（网页版）。
 */
export function useLibraryFolders() {
  const workspace = getWorkspace();
  // 工作区的文件夹跟着硬盘变（外部新建、改名也会反映过来）
  useSyncExternalStore(workspace ? workspace.subscribe : noop, () => workspace?.version ?? 0);
  const [localFolders, setLocalFolders] = useState<Folder[]>(() => loadFolders());
  const [expanded, setExpandedState] = useState<Set<string>>(loadExpanded);
  const folders = workspace ? workspace.folders : localFolders;

  const update = useCallback((next: Folder[]) => {
    setLocalFolders(next);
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

  const create = async (parentId?: string): Promise<Folder> => {
    if (workspace) {
      const siblings = folders.filter((folder) => folder.parentId === parentId).map((folder) => folder.name);
      const folder = await workspace.createFolder(parentId, uniqueFolderName(DEFAULT_FOLDER_NAME, siblings));
      if (parentId) setExpanded(parentId, true);
      return folder;
    }
    const folder = createFolder(folders, parentId);
    update([...folders, folder]);
    if (folder.parentId) setExpanded(folder.parentId, true);
    return folder;
  };

  const rename = async (id: string, name: string) => {
    if (workspace) {
      const path = await workspace.renameFolder(id, name);
      if (expanded.has(id)) { setExpanded(id, false); setExpanded(path, true); }
      return;
    }
    update(folders.map((folder) => (folder.id === id ? { ...folder, name: name.slice(0, 60) } : folder)));
  };

  const move = async (id: string, parentId: string | undefined) => {
    if (!canMoveFolder(folders, id, parentId)) return;
    const target = resolveFolderId(folders, parentId);
    if (workspace) {
      const path = await workspace.moveFolder(id, target);
      if (expanded.has(id)) { setExpanded(id, false); setExpanded(path, true); }
    } else {
      update(folders.map((folder) => (folder.id === id ? { ...folder, parentId: target } : folder)));
    }
    if (target) setExpanded(target, true);
  };

  /**
   * 删掉文件夹，里面的文章和子文件夹上移一层。
   * 网页版返回需要改 folderId 的文章，由文章库去改；工作区里直接在硬盘上挪好，moves 为空。
   */
  const remove = async (id: string, articles: Pick<Article, 'id' | 'folderId'>[]) => {
    if (workspace) {
      const moved = await workspace.removeFolder(id);
      return { moves: [] as Array<{ id: string; folderId: string | undefined }>, moved };
    }
    const result = removeFolder(folders, articles, id);
    update(result.folders);
    return { moves: result.moves, moved: result.moves.length };
  };

  return { folders, expanded, setExpanded, create, rename, move, remove };
}
