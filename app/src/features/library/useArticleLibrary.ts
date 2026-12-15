import { useCallback, useEffect, useRef, useState } from 'react';
import * as store from './libraryBackend';
import type { ArticleStyle } from './articleStyle';
import { getWorkspace, WorkspaceConflict } from '../workspace/workspaceLibrary';
import { isDraftFresh } from '../../services/draftStorage';
import {
  countVersionChars,
  createArticle,
  deriveTitle,
  metaForCopy,
  newId,
  shouldAutoVersion,
  UNTITLED,
  type Article,
  type ArticleMeta,
  type ArticleVersion,
} from './libraryModel';

/** 上次打开的是哪篇（导入备份后要指向一篇真的在的，见 backupService） */
export const CURRENT_KEY = 'gzh_current_article';
const SYNC_DELAY = 1200;
export const NEW_ARTICLE_TEMPLATE = '# 新文章\n\n';

function rememberCurrent(id: string) {
  try { localStorage.setItem(CURRENT_KEY, id); } catch { /* 下次启动打开最近编辑的那篇 */ }
}

/**
 * 工作区里最后一次把当前文章写进文件时，文件的修改时间。
 * 下次启动时文件还是这个时间，说明没人在外面动过，编辑器草稿（可能多了最后一秒的输入）为准；
 * 不是，说明文件在外面被改过，以硬盘为准。
 */
const SYNCED_KEY = 'gzh_workspace_synced';
function rememberSynced(id: string) {
  const mtime = getWorkspace()?.fileUpdatedAt(id);
  if (mtime === undefined) return;
  try { localStorage.setItem(SYNCED_KEY, JSON.stringify({ id, mtime })); } catch { /* 同上 */ }
}
function wasSynced(id: string): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(SYNCED_KEY) || 'null');
    return saved?.id === id && saved.mtime === getWorkspace()?.fileUpdatedAt(id);
  } catch {
    return false;
  }
}

/** 文章在别的程序里被改过，而编辑器里也有没写进去的改动 */
export interface LibraryConflict {
  articleId: string;
  title: string;
  diskMarkdown: string;
  diskUpdatedAt: number;
}

interface Options {
  /** 当前编辑器里的正文（最新值） */
  getMarkdown: () => string;
  /** 工作区里的文件在外面被改了（或启动时硬盘上的更新）：把这篇载入编辑器 */
  onExternalChange?: (article: Article) => void;
}

/**
 * 文章库：当前文章的正文仍然由编辑器自己的草稿机制实时保存，
 * 这里在停止输入后同步进 IndexedDB，并按规则存历史版本。
 */
export function useArticleLibrary({ getMarkdown, onExternalChange }: Options) {
  const [articles, setArticles] = useState<Article[]>([]);
  const [current, setCurrent] = useState<Article | null>(null);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<LibraryConflict | null>(null);
  const conflictRef = useRef<LibraryConflict | null>(null);
  const onExternalRef = useRef(onExternalChange);
  useEffect(() => { onExternalRef.current = onExternalChange; }, [onExternalChange]);
  const showConflict = (next: LibraryConflict | null) => { conflictRef.current = next; setConflict(next); };
  const currentRef = useRef<Article | null>(null);
  const lastVersionRef = useRef<ArticleVersion | undefined>(undefined);
  const timerRef = useRef<number | null>(null);
  const getMarkdownRef = useRef(getMarkdown);
  useEffect(() => { getMarkdownRef.current = getMarkdown; }, [getMarkdown]);

  const setCurrentArticle = (article: Article | null) => {
    currentRef.current = article;
    setCurrent(article);
  };

  const refresh = useCallback(async () => {
    try { setArticles(await store.listArticles()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);

  const loadLastVersion = async (articleId: string) => {
    lastVersionRef.current = (await store.listVersions(articleId))[0];
  };

  const saveVersion = useCallback(async (markdown: string, label: string) => {
    const article = currentRef.current;
    if (!article || !markdown.trim()) return;
    if (lastVersionRef.current?.markdown === markdown) return;
    const version: ArticleVersion = { id: newId('v'), articleId: article.id, markdown, label, savedAt: Date.now(), chars: countVersionChars(markdown) };
    await store.addVersion(version);
    lastVersionRef.current = version;
  }, []);

  /** 把编辑器里的正文写回当前文章；必要时顺便存一个自动版本 */
  const flush = useCallback(async () => {
    if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
    const article = currentRef.current;
    if (!article) return;
    // 有冲突没解决时先不写，免得覆盖硬盘上的
    if (conflictRef.current?.articleId === article.id) return;
    const markdown = getMarkdownRef.current();
    if (markdown !== article.markdown) {
      // 附加信息以最新的为准（等输入停下的这段时间里，排版可能刚改过）
      const base = currentRef.current?.id === article.id ? currentRef.current : article;
      const next: Article = { ...base, markdown, title: article.titleLocked ? article.title : deriveTitle(markdown), updatedAt: Date.now() };
      try {
        await store.putArticle(next);
      } catch (e) {
        if (!(e instanceof WorkspaceConflict)) throw e;
        showConflict({ articleId: article.id, title: article.title, diskMarkdown: e.diskMarkdown, diskUpdatedAt: e.diskUpdatedAt });
        return;
      }
      const saved = (await store.getArticle(next.id)) ?? next;
      setCurrentArticle(saved);
      setArticles((list) => [saved, ...list.filter((item) => item.id !== saved.id)]);
      rememberSynced(saved.id);
    }
    if (shouldAutoVersion(markdown, lastVersionRef.current, Date.now())) await saveVersion(markdown, '自动保存');
  }, [saveVersion]);

  // 启动：找到上次打开的文章；第一次使用时把现有草稿变成第一篇文章
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await store.listArticles();
        const markdown = getMarkdownRef.current();
        let storedId: string | null = null;
        try { storedId = localStorage.getItem(CURRENT_KEY); } catch { storedId = null; }
        let article = list.find((item) => item.id === storedId);
        if (!article) {
          article = createArticle(markdown);
          await store.putArticle(article);
          list.unshift(article);
        } else if (article.markdown !== markdown) {
          if (!isDraftFresh()) {
            // 本机草稿上次写满了、不是最新的：以文章库为准，不拿旧草稿覆盖
            onExternalRef.current?.(article);
          } else if (getWorkspace() && !wasSynced(article.id)) {
            // 工作区里的文件在外面被改过：以硬盘为准；编辑器里那份存成一个历史版本，两边都不丢
            if (markdown.trim()) {
              await store.addVersion({ id: newId('v'), articleId: article.id, markdown, label: '上次关闭前编辑器里的内容', savedAt: Date.now(), chars: countVersionChars(markdown) });
            }
            onExternalRef.current?.(article);
          } else {
            // 编辑器草稿比文章库新（草稿 0.8 秒就落盘，这里要等 1.2 秒）
            article = { ...article, markdown, title: article.titleLocked ? article.title : deriveTitle(markdown), updatedAt: Date.now() };
            await store.putArticle(article);
            article = (await store.getArticle(article.id)) ?? article;
          }
        }
        if (cancelled) return;
        rememberCurrent(article.id);
        rememberSynced(article.id);
        setCurrentArticle(article);
        await loadLastVersion(article.id);
        setArticles(await store.listArticles());
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 工作区：外面的程序改了文件、加了文件
  useEffect(() => {
    const workspace = getWorkspace();
    if (!workspace) return;
    const offList = workspace.subscribe(() => { void refresh(); });
    const offExternal = workspace.onExternal(({ article, kind }) => {
      const current = currentRef.current;
      if (!current || article.id !== current.id) return;
      if (kind === 'removed') {
        setError(`「${current.title}」的文件在外面被删除或挪走了。继续编辑会重新存一个新文件。`);
        return;
      }
      const editor = getMarkdownRef.current();
      if (editor === article.markdown) { setCurrentArticle(article); rememberSynced(article.id); return; }
      if (editor === current.markdown) {
        // 编辑器里没有没写进去的改动：直接换成硬盘上的
        if (timerRef.current !== null) { window.clearTimeout(timerRef.current); timerRef.current = null; }
        setCurrentArticle(article);
        rememberSynced(article.id);
        onExternalRef.current?.(article);
        return;
      }
      showConflict({ articleId: article.id, title: article.title, diskMarkdown: article.markdown, diskUpdatedAt: workspace.fileUpdatedAt(article.id) ?? Date.now() });
    });
    return () => { offList(); offExternal(); };
  }, [refresh]);

  /** 冲突时作者的选择：用硬盘上的，或者保留编辑器里的（覆盖硬盘上的，硬盘上那份存成历史版本） */
  const resolveConflict = useCallback(async (choice: 'disk' | 'mine') => {
    const pending = conflictRef.current;
    const article = currentRef.current;
    const workspace = getWorkspace();
    if (!pending || !article || article.id !== pending.articleId || !workspace) { showConflict(null); return; }
    const mine = getMarkdownRef.current();
    if (choice === 'disk') {
      if (mine.trim() && mine !== pending.diskMarkdown) await saveVersion(mine, '冲突时编辑器里的内容');
      workspace.acceptDisk(article.id, pending.diskMarkdown, pending.diskUpdatedAt);
      const next = (await store.getArticle(article.id)) ?? { ...article, markdown: pending.diskMarkdown };
      showConflict(null);
      setCurrentArticle(next);
      rememberSynced(next.id);
      onExternalRef.current?.(next);
    } else {
      await store.addVersion({ id: newId('v'), articleId: article.id, markdown: pending.diskMarkdown, label: '冲突时硬盘上的内容', savedAt: Date.now(), chars: countVersionChars(pending.diskMarkdown) });
      workspace.acceptDisk(article.id, pending.diskMarkdown, pending.diskUpdatedAt);
      setCurrentArticle((await store.getArticle(article.id)) ?? article);
      showConflict(null);
      await flush();
    }
  }, [flush, saveVersion]);

  /** 正文变化后调用：停止输入一会儿再写数据库 */
  const scheduleSync = useCallback(() => {
    if (!currentRef.current) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush().catch((e) => setError(e instanceof Error ? e.message : String(e)));
    }, SYNC_DELAY);
  }, [flush]);

  /** 切换前把当前文章存好并留一个版本，返回目标文章 */
  const switchTo = useCallback(async (id: string): Promise<Article | null> => {
    if (currentRef.current?.id === id) return null;
    await flush();
    await saveVersion(getMarkdownRef.current(), '切换文章前');
    const target = await store.getArticle(id);
    if (!target) { await refresh(); return null; }
    showConflict(null);
    rememberCurrent(target.id);
    rememberSynced(target.id);
    setCurrentArticle(target);
    await loadLastVersion(target.id);
    await refresh();
    return target;
  }, [flush, refresh, saveVersion]);

  const create = useCallback(async (markdown = NEW_ARTICLE_TEMPLATE, folderId?: string): Promise<Article> => {
    await flush();
    await saveVersion(getMarkdownRef.current(), '切换文章前');
    let article: Article = { ...createArticle(markdown), ...(folderId ? { folderId } : {}) };
    await store.putArticle(article);
    // 工作区里文件名可能因为重名加了序号：以存下来的为准
    article = (await store.getArticle(article.id)) ?? article;
    rememberCurrent(article.id);
    rememberSynced(article.id);
    setCurrentArticle(article);
    lastVersionRef.current = undefined;
    await refresh();
    return article;
  }, [flush, refresh, saveVersion]);

  const duplicate = useCallback(async (id: string) => {
    await flush();
    const source = await store.getArticle(id);
    if (!source) return;
    const copy: Article = { ...createArticle(source.markdown), title: `${source.title}（副本）`, titleLocked: true, meta: metaForCopy(source.meta), ...(source.folderId ? { folderId: source.folderId } : {}) };
    await store.putArticle(copy);
    await refresh();
  }, [flush, refresh]);

  const rename = useCallback(async (id: string, title: string) => {
    if (id === currentRef.current?.id) await flush();
    const article = id === currentRef.current?.id ? currentRef.current : await store.getArticle(id);
    if (!article) return;
    const trimmed = title.trim();
    const next: Article = trimmed
      ? { ...article, title: trimmed, titleLocked: true }
      : { ...article, title: deriveTitle(article.markdown), titleLocked: false };
    await store.putArticle(next);
    if (id === currentRef.current?.id) { setCurrentArticle((await store.getArticle(id)) ?? next); rememberSynced(id); }
    await refresh();
  }, [flush, refresh]);

  /** 删除文章；删的是当前这篇时，返回接下来要打开的文章 */
  const remove = useCallback(async (id: string): Promise<Article | null> => {
    await store.deleteArticle(id);
    if (id !== currentRef.current?.id) { await refresh(); return null; }
    const rest = await store.listArticles();
    const next = rest[0] ?? createArticle(NEW_ARTICLE_TEMPLATE);
    if (!rest.length) await store.putArticle(next);
    rememberCurrent(next.id);
    setCurrentArticle(next);
    await loadLastVersion(next.id);
    await refresh();
    return next;
  }, [refresh]);

  /** 把文章挪进某个文件夹（undefined 是最外层）；不改编辑时间 */
  const move = useCallback(async (moves: Array<{ id: string; folderId: string | undefined }>) => {
    if (!moves.length) return;
    if (moves.some((item) => item.id === currentRef.current?.id)) await flush();
    for (const { id, folderId } of moves) {
      const article = id === currentRef.current?.id ? currentRef.current : await store.getArticle(id);
      if (!article || article.folderId === folderId) continue;
      const next: Article = { ...article, folderId };
      if (!folderId) delete next.folderId;
      await store.putArticle(next);
      if (id === currentRef.current?.id) { setCurrentArticle((await store.getArticle(id)) ?? next); rememberSynced(id); }
    }
    await refresh();
  }, [flush, refresh]);

  const updateMeta = useCallback(async (patch: Partial<ArticleMeta> & { title?: string }) => {
    await flush();
    const article = currentRef.current;
    if (!article) return;
    const { title, ...meta } = patch;
    const next: Article = { ...article, meta: { ...article.meta, ...meta } };
    if (title !== undefined && title.trim() && title.trim() !== article.title) {
      next.title = title.trim();
      next.titleLocked = true;
    }
    await store.putArticle(next);
    setCurrentArticle((await store.getArticle(next.id)) ?? next);
    rememberSynced(next.id);
    await refresh();
  }, [flush, refresh]);

  /** 改任意一篇的附加信息（比如在文章栏里标为定稿）；是当前这篇就走 updateMeta */
  const setArticleMeta = useCallback(async (id: string, patch: Partial<ArticleMeta>) => {
    if (id === currentRef.current?.id) { await updateMeta(patch); return; }
    const article = await store.getArticle(id);
    if (!article) return;
    const meta: ArticleMeta = { ...article.meta, ...patch };
    for (const key of Object.keys(patch) as Array<keyof ArticleMeta>) if (patch[key] === undefined) delete meta[key];
    await store.putArticle({ ...article, meta });
    await refresh();
  }, [updateMeta, refresh]);

  /**
   * 只改一篇的排版：不碰正文、不改编辑时间、不挪它在列表里的位置。
   * 不走 updateMeta：那会先把编辑器里的正文写回当前文章——刚切换文章的那一下，编辑器里还是上一篇的正文。
   */
  const setArticleStyle = useCallback(async (id: string, style: ArticleStyle) => {
    const isCurrent = currentRef.current?.id === id;
    const article = isCurrent ? currentRef.current : await store.getArticle(id);
    if (!article) return;
    const next: Article = { ...article, meta: { ...article.meta, style } };
    // 先改内存里的：这时如果正好有一次正文同步，会带上新的排版
    if (isCurrent) currentRef.current = next;
    await store.putArticle(next);
    const meta = ((await store.getArticle(id)) ?? next).meta;
    if (currentRef.current?.id === id) setCurrentArticle({ ...currentRef.current, meta });
    setArticles((list) => list.map((item) => (item.id === id ? { ...item, meta } : item)));
  }, []);

  const versions = useCallback(async () => {
    const article = currentRef.current;
    if (!article) return [];
    await flush();
    return store.listVersions(article.id);
  }, [flush]);

  return {
    ready: Boolean(current),
    error,
    conflict,
    resolveConflict,
    articles,
    current,
    title: current?.title ?? UNTITLED,
    scheduleSync,
    flush,
    saveVersion,
    switchTo,
    create,
    duplicate,
    rename,
    remove,
    move,
    updateMeta,
    setArticleMeta,
    setArticleStyle,
    versions,
    refresh,
  };
}

export type ArticleLibrary = ReturnType<typeof useArticleLibrary>;
