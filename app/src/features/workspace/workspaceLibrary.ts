/**
 * 文章库的「工作区」存法：文章就是硬盘上一个文件夹里的 .md 文件（桌面版）。
 *
 * 对外提供和 libraryStore.ts（IndexedDB）一样的读写函数，文章库钩子不用关心底下是哪一种；
 * 另外提供文件夹的增删改挪、外部改动的通知。
 *
 * - 写回时带上次读到的修改时间：硬盘上的被别的程序改过，就不写，抛 WorkspaceConflict 交给页面问作者。
 * - 外部改动（Claude Code、记事本、git）由桌面端监听，这里重新读一遍目录，再告诉页面哪篇变了。
 * - 自己刚写的文件也会触发监听：内容和缓存一样就不算外部改动。
 */
import { MAX_VERSIONS, type Article, type ArticleVersion } from '../library/libraryModel';
import type { Folder } from '../library/folders';
import {
  emptyState,
  fileNameFor,
  joinPath,
  parentOf,
  parseState,
  reconcile,
  remapPath,
  stemOf,
  type WorkspaceBridge,
  type WorkspaceData,
  type WorkspaceState,
} from './workspaceModel';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export function getWorkspaceBridge(): WorkspaceBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.workspace ?? null : null;
}

/** 硬盘上的文件在上次读取之后被别的程序改过 */
export class WorkspaceConflict extends Error {
  readonly articleId: string;
  readonly diskMarkdown: string;
  readonly diskUpdatedAt: number;
  constructor(articleId: string, diskMarkdown: string, diskUpdatedAt: number) {
    super('这篇文章在别的程序里被改过了');
    this.name = 'WorkspaceConflict';
    this.articleId = articleId;
    this.diskMarkdown = diskMarkdown;
    this.diskUpdatedAt = diskUpdatedAt;
  }
}

export interface ExternalChange {
  article: Article;
  /** removed：文件被删了或挪走了（外部） */
  kind: 'changed' | 'removed';
}

export class WorkspaceLibrary {
  dir = '';
  private bridge: WorkspaceBridge;
  private state: WorkspaceState = emptyState();
  private articles = new Map<string, Article>();
  private files = new Map<string, { path: string; updatedAt: number }>();
  folders: Folder[] = [];
  private listeners = new Set<() => void>();
  private externalListeners = new Set<(change: ExternalChange) => void>();
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  /** 自己正在改的路径：监听回来的这些事件不算外部改动 */
  private busy = 0;
  version = 0;

  constructor(bridge: WorkspaceBridge) {
    this.bridge = bridge;
  }

  get active() { return Boolean(this.dir); }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  onExternal(listener: (change: ExternalChange) => void) { this.externalListeners.add(listener); return () => { this.externalListeners.delete(listener); }; }
  private emit() { this.version++; this.listeners.forEach((listener) => listener()); }

  /** 打开工作区（并记住它），开始监听 */
  async open(dir: string) {
    const data = await unwrap(this.bridge.open(dir));
    this.dir = dir;
    this.state = parseState(await unwrap(this.bridge.dataRead(dir, 'state')).catch(() => null));
    await this.apply(data, false);
    await unwrap(this.bridge.watch(dir, () => this.scheduleReload())).catch((error) => console.warn('[工作区] 监听失败', error));
  }

  private async apply(data: WorkspaceData, notify: boolean) {
    const before = new Map(this.articles);
    const result = reconcile(data, this.state);
    this.state = result.state;
    this.files = result.files;
    this.articles = new Map(result.articles.map((article) => [article.id, article]));
    this.folders = result.folders;
    if (result.changed) await this.saveState();
    this.emit();
    if (!notify) return;
    for (const [id, old] of before) {
      const now = this.articles.get(id);
      if (!now) this.externalListeners.forEach((listener) => listener({ article: old, kind: 'removed' }));
      else if (now.markdown !== old.markdown) this.externalListeners.forEach((listener) => listener({ article: now, kind: 'changed' }));
    }
  }

  private scheduleReload() {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => { this.reloadTimer = null; void this.reload(); }, 300);
  }

  /** 重新读一遍目录（外部改动后） */
  async reload() {
    if (!this.dir) return;
    if (this.busy) { this.scheduleReload(); return; }
    try {
      await this.apply(await unwrap(this.bridge.load(this.dir)), true);
    } catch (error) {
      console.warn('[工作区] 刷新失败', error);
    }
  }

  private async saveState() {
    await unwrap(this.bridge.dataWrite(this.dir, 'state', JSON.stringify(this.state)));
  }

  private async run<T>(job: () => Promise<T>): Promise<T> {
    this.busy++;
    try { return await job(); } finally { this.busy--; }
  }

  /** 文件名重名时依次试「名字 2」「名字 3」 */
  private async renameUnique(path: string, stem: string): Promise<string> {
    const ext = path.slice(path.lastIndexOf('.')) || '.md';
    let lastError: unknown;
    for (let n = 1; n <= 20; n++) {
      const name = `${n === 1 ? stem : `${stem} ${n}`}${ext}`;
      if (joinPath(parentOf(path), name) === path) return path;
      try { return await unwrap(this.bridge.rename(this.dir, path, name)); } catch (error) { lastError = error; if (!/已经有/.test(String(error))) break; }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /* ---------------- 和 libraryStore.ts 一样的接口 ---------------- */

  listArticles = async (): Promise<Article[]> => [...this.articles.values()].sort((a, b) => b.updatedAt - a.updatedAt);

  getArticle = async (id: string): Promise<Article | undefined> => this.articles.get(id);

  /** 新文章建文件；已有的按差异改名、挪位置、写正文、记推送信息 */
  putArticle = (next: Article): Promise<void> => this.run(async () => {
    const prev = this.articles.get(next.id);
    const file = this.files.get(next.id);
    let path: string;
    let updatedAt: number;
    if (!prev || !file) {
      const created = await unwrap(this.bridge.create(this.dir, next.folderId ?? '', fileNameFor(next.title), next.markdown));
      path = created.path;
      updatedAt = created.updatedAt;
    } else {
      path = file.path;
      updatedAt = file.updatedAt;
      if ((prev.folderId ?? '') !== (next.folderId ?? '')) path = await unwrap(this.bridge.move(this.dir, path, next.folderId ?? ''));
      const wanted = fileNameFor(next.title);
      if (wanted !== stemOf(path)) path = await this.renameUnique(path, wanted);
      if (next.markdown !== prev.markdown) {
        const written = await unwrap(this.bridge.write(this.dir, path, next.markdown, updatedAt));
        if (written.kind === 'conflict') {
          if (path !== file.path) { this.files.set(next.id, { path, updatedAt }); this.state.articles[next.id] = { ...this.state.articles[next.id], path }; await this.saveState(); }
          throw new WorkspaceConflict(next.id, written.diskContent, written.diskUpdatedAt);
        }
        updatedAt = written.updatedAt;
      }
    }
    this.files.set(next.id, { path, updatedAt });
    this.state.articles[next.id] = { path, meta: next.meta, titleLocked: next.titleLocked, createdAt: next.createdAt };
    const folder = parentOf(path);
    const stored: Article = { ...next, title: stemOf(path), updatedAt: Math.max(next.updatedAt, updatedAt) };
    if (folder) stored.folderId = folder; else delete stored.folderId;
    this.articles.set(next.id, stored);
    await this.saveState();
    this.emit();
  });

  /** 删除：进系统回收站 */
  deleteArticle = (id: string): Promise<void> => this.run(async () => {
    const file = this.files.get(id);
    if (file) await unwrap(this.bridge.trash(this.dir, file.path));
    this.files.delete(id);
    this.articles.delete(id);
    delete this.state.articles[id];
    await this.saveState();
    this.emit();
  });

  listVersions = async (articleId: string): Promise<ArticleVersion[]> => {
    try {
      const raw = JSON.parse((await unwrap(this.bridge.dataRead(this.dir, `versions/${articleId}`))) || '[]');
      return Array.isArray(raw) ? (raw as ArticleVersion[]).sort((a, b) => b.savedAt - a.savedAt) : [];
    } catch {
      return [];
    }
  };

  addVersion = async (version: ArticleVersion): Promise<void> => {
    const list = await this.listVersions(version.articleId);
    const next = [version, ...list.filter((item) => item.id !== version.id)].slice(0, MAX_VERSIONS);
    await unwrap(this.bridge.dataWrite(this.dir, `versions/${version.articleId}`, JSON.stringify(next)));
  };

  exportLibrary = async (): Promise<{ articles: Article[]; versions: ArticleVersion[] }> => {
    const articles = await this.listArticles();
    const versions = (await Promise.all(articles.map((article) => this.listVersions(article.id)))).flat();
    return { articles, versions };
  };

  /**
   * 从备份恢复：同一篇（id 相同）覆盖正文，其余新建文件；工作区里原有的文件不删。
   * 一篇写不进去不拦住其他的，返回没写进去的和原因（导入结果里要列出来）。
   */
  importLibrary = async (articles: Article[], versions: ArticleVersion[]): Promise<ImportFailure[]> => {
    const failed: ImportFailure[] = [];
    const ok = new Set<string>();
    for (const article of articles) {
      const existing = this.articles.get(article.id);
      try {
        await this.putArticle(existing ? { ...existing, markdown: article.markdown, meta: article.meta } : article);
        ok.add(article.id);
      } catch (error) {
        failed.push({ id: article.id, title: article.title, reason: error instanceof WorkspaceConflict ? '硬盘上的文件刚被别的程序改过，没有覆盖' : error instanceof Error ? error.message : String(error) });
      }
    }
    for (const version of versions) {
      try { await this.addVersion(version); } catch { /* 历史版本写不进去不影响正文；算在对账里 */ }
    }
    return failed;
  };

  /** 作者选了「保留编辑器里的」：以硬盘上现在的为底，下次写回直接覆盖 */
  acceptDisk(id: string, diskMarkdown: string, diskUpdatedAt: number) {
    const file = this.files.get(id);
    const article = this.articles.get(id);
    if (file) this.files.set(id, { ...file, updatedAt: diskUpdatedAt });
    if (article) this.articles.set(id, { ...article, markdown: diskMarkdown });
  }

  /* ---------------- 文件夹 ---------------- */

  createFolder = (parentId: string | undefined, name: string): Promise<Folder> => this.run(async () => {
    const path = await unwrap(this.bridge.mkdir(this.dir, parentId ?? '', name));
    const folder: Folder = { id: path, name: path.slice(path.lastIndexOf('/') + 1), ...(parentId ? { parentId } : {}), createdAt: Date.now() };
    this.folders = [...this.folders, folder];
    this.emit();
    return folder;
  });

  /** 文件夹改名或挪位置以后，里面所有文章和子文件夹的路径跟着换 */
  private remap(from: string, to: string) {
    for (const [id, file] of this.files) {
      const path = remapPath(file.path, from, to);
      if (path === file.path) continue;
      this.files.set(id, { ...file, path });
      this.state.articles[id] = { ...this.state.articles[id], path };
      const article = this.articles.get(id);
      if (article) this.articles.set(id, { ...article, folderId: parentOf(path) || undefined });
    }
    this.folders = this.folders.map((folder) => {
      const id = remapPath(folder.id, from, to);
      const parentId = parentOf(id);
      return { id, name: id.slice(id.lastIndexOf('/') + 1), ...(parentId ? { parentId } : {}), createdAt: folder.createdAt };
    });
  }

  renameFolder = (id: string, name: string): Promise<string> => this.run(async () => {
    const path = await unwrap(this.bridge.rename(this.dir, id, name));
    this.remap(id, path);
    await this.saveState();
    this.emit();
    return path;
  });

  moveFolder = (id: string, parentId: string | undefined): Promise<string> => this.run(async () => {
    const path = await unwrap(this.bridge.move(this.dir, id, parentId ?? ''));
    this.remap(id, path);
    await this.saveState();
    this.emit();
    return path;
  });

  /**
   * 删除文件夹：和以前一样，里面的文章和子文件夹先挪到上一层，再把空文件夹放进回收站。
   * 上一层有同名的挪不过去时停下来，什么都不删。返回挪上去的文章数。
   */
  removeFolder = (id: string): Promise<number> => this.run(async () => {
    const parent = parentOf(id);
    const childFolders = this.folders.filter((folder) => folder.parentId === id);
    const childArticles = [...this.files.entries()].filter(([, file]) => parentOf(file.path) === id);
    for (const folder of childFolders) {
      const path = await unwrap(this.bridge.move(this.dir, folder.id, parent));
      this.remap(folder.id, path);
    }
    for (const [articleId, file] of childArticles) {
      const path = await unwrap(this.bridge.move(this.dir, file.path, parent));
      this.files.set(articleId, { ...file, path });
      this.state.articles[articleId] = { ...this.state.articles[articleId], path };
      const article = this.articles.get(articleId);
      if (article) this.articles.set(articleId, { ...article, folderId: parent || undefined });
    }
    await unwrap(this.bridge.trash(this.dir, id));
    this.folders = this.folders.filter((folder) => folder.id !== id);
    await this.saveState();
    this.emit();
    return childArticles.length;
  });

  /** 在资源管理器里显示（不传就是打开工作区文件夹） */
  reveal(articleId?: string) {
    const path = articleId ? this.files.get(articleId)?.path ?? '' : '';
    return unwrap(this.bridge.reveal(this.dir, path));
  }

  pathOf(articleId: string) { return this.files.get(articleId)?.path; }
  fileUpdatedAt(articleId: string) { return this.files.get(articleId)?.updatedAt; }
}

/* ---------------- 全局唯一的一个 ---------------- */

let instance: WorkspaceLibrary | null = null;

/** 当前打开的工作区（没有就是 null：网页版、或者桌面版还没选） */
export interface ImportFailure { id: string; title: string; reason: string }

export function getWorkspace(): WorkspaceLibrary | null {
  return instance?.active ? instance : null;
}

export async function openWorkspace(dir: string): Promise<WorkspaceLibrary> {
  const bridge = getWorkspaceBridge();
  if (!bridge) throw new Error('只有桌面版能把文章存在硬盘上。');
  const library = new WorkspaceLibrary(bridge);
  await library.open(dir);
  instance = library;
  return library;
}

/**
 * 换一个工作区：选文件夹、记住它，然后整页重新载入（文章栏、编辑器、监听都从新文件夹开始）。
 * 先把当前文章写进旧工作区的事由调用方在之前做好；这里不搬文章。
 */
export async function switchWorkspace(): Promise<void> {
  const bridge = getWorkspaceBridge();
  if (!bridge) throw new Error('只有桌面版能把文章存在硬盘上。');
  const picked = await unwrap(bridge.pick());
  if (!picked || picked === instance?.dir) return;
  await unwrap(bridge.open(picked));
  window.location.reload();
}

/** 测试用 */
export function setWorkspaceForTest(library: WorkspaceLibrary | null) { instance = library; }
