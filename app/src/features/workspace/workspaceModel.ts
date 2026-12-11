/**
 * 工作区（硬盘上的文件夹）和文章库之间的对照：纯函数，方便测试。
 *
 * - 文件就是文章，文件夹就是文件夹。文件名（去掉扩展名）就是文章名。
 * - 每篇文章另有一个不变的 id（存在应用数据目录的 state.json 里，对照到文件路径）：
 *   改名、挪位置时，推送信息、历史版本、「上次打开的是哪篇」都跟着 id 走，不会丢。
 * - 文件夹的 id 就是它的相对路径。
 */
import { newId, type Article, type ArticleMeta } from '../library/libraryModel';
import type { Folder } from '../library/folders';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface WorkspaceFile {
  /** 相对工作区的路径，/ 分隔，含扩展名 */
  path: string;
  content: string;
  updatedAt: number;
}
export interface WorkspaceData {
  files: WorkspaceFile[];
  dirs: string[];
}
export type WriteResult =
  | { kind: 'ok'; updatedAt: number }
  | { kind: 'conflict'; diskContent: string; diskUpdatedAt: number };

/** 桌面端（Tauri，src-tauri/src/workspace.rs）提供的工作区接口 */
export interface WorkspaceBridge {
  recall(): Promise<Result<string | null>>;
  pick(): Promise<Result<string | null>>;
  open(dir: string): Promise<Result<WorkspaceData>>;
  load(dir: string): Promise<Result<WorkspaceData>>;
  read(dir: string, path: string): Promise<Result<WorkspaceFile>>;
  write(dir: string, path: string, content: string, baseUpdatedAt: number | null): Promise<Result<WriteResult>>;
  create(dir: string, parent: string, name: string, content: string): Promise<Result<{ path: string; updatedAt: number }>>;
  mkdir(dir: string, parent: string, name: string): Promise<Result<string>>;
  rename(dir: string, path: string, name: string): Promise<Result<string>>;
  move(dir: string, path: string, toParent: string): Promise<Result<string>>;
  trash(dir: string, path: string): Promise<Result<boolean>>;
  reveal(dir: string, path: string): Promise<Result<void>>;
  watch(dir: string, onChange: (paths: string[]) => void): Promise<Result<void>>;
  dataRead(dir: string, key: string): Promise<Result<string | null>>;
  dataWrite(dir: string, key: string, json: string): Promise<Result<void>>;
  /** 把老版本放在应用数据目录里的 images/ 复制进工作区（不覆盖同名文件），返回复制了几张 */
  migrateImages(dir: string): Promise<Result<number>>;
}

/** 每篇文章在工作区之外记的东西 */
export interface EntryState {
  path: string;
  meta: ArticleMeta;
  /** false：文件名跟着正文标题自动改（萝卜新建、还没手动改过名的文章） */
  titleLocked: boolean;
  createdAt: number;
}
export interface WorkspaceState {
  version: 1;
  articles: Record<string, EntryState>;
}
export const emptyState = (): WorkspaceState => ({ version: 1, articles: {} });

export function parseState(json: string | null): WorkspaceState {
  if (!json) return emptyState();
  try {
    const raw = JSON.parse(json);
    const state = emptyState();
    if (raw && typeof raw.articles === 'object') {
      for (const [id, entry] of Object.entries(raw.articles as Record<string, Partial<EntryState>>)) {
        if (!entry || typeof entry.path !== 'string') continue;
        state.articles[id] = {
          path: entry.path,
          meta: entry.meta && typeof entry.meta === 'object' ? entry.meta : {},
          titleLocked: entry.titleLocked !== false,
          createdAt: Number(entry.createdAt) || 0,
        };
      }
    }
    return state;
  } catch {
    return emptyState();
  }
}

/* ---------------- 路径 ---------------- */

export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const stemOf = (path: string) => baseOf(path).replace(/\.(md|markdown|txt)$/i, '');
export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);

/** 路径在 from 这个文件夹（或就是它）下面时，换成 to 开头 */
export function remapPath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;
}

/**
 * 标题 → 文件名（不含扩展名）：去掉 Windows 不允许的字符，压掉空白，限制长度。
 * 标题全是不能用的字符时返回「未命名文章」。
 */
export function fileNameFor(title: string): string {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  if (!cleaned || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned)) return '未命名文章';
  return cleaned;
}

/* ---------------- 读进来：文件树 → 文章、文件夹 ---------------- */

export interface Reconciled {
  articles: Article[];
  folders: Folder[];
  /** 文章 id → 它的文件路径和硬盘修改时间 */
  files: Map<string, { path: string; updatedAt: number }>;
  state: WorkspaceState;
  /** state 有变化（新文件分了 id、找不到的文件去掉了），需要写回 */
  changed: boolean;
}

/**
 * 按 state 里的对照给每个文件找到文章 id；新出现的文件（外部建的、拷进来的）分一个新 id，
 * 不自动改它的文件名（titleLocked）。state 里有、硬盘上没有了的记录去掉。
 */
export function reconcile(data: WorkspaceData, previous: WorkspaceState, makeId = () => newId('a')): Reconciled {
  const byPath = new Map<string, string>();
  for (const [id, entry] of Object.entries(previous.articles)) byPath.set(entry.path, id);
  const state = emptyState();
  const articles: Article[] = [];
  const files = new Map<string, { path: string; updatedAt: number }>();
  let changed = false;
  for (const file of data.files) {
    let id = byPath.get(file.path);
    let entry = id ? previous.articles[id] : undefined;
    if (!id || !entry) {
      id = makeId();
      entry = { path: file.path, meta: {}, titleLocked: true, createdAt: file.updatedAt };
      changed = true;
    }
    state.articles[id] = entry;
    files.set(id, { path: file.path, updatedAt: file.updatedAt });
    const folder = parentOf(file.path);
    articles.push({
      id,
      title: stemOf(file.path),
      titleLocked: entry.titleLocked,
      markdown: file.content,
      meta: entry.meta,
      ...(folder ? { folderId: folder } : {}),
      createdAt: entry.createdAt || file.updatedAt,
      updatedAt: file.updatedAt,
    });
  }
  if (Object.keys(previous.articles).some((id) => !state.articles[id])) changed = true;
  const folders: Folder[] = data.dirs.map((dir) => ({ id: dir, name: baseOf(dir), ...(parentOf(dir) ? { parentId: parentOf(dir) } : {}), createdAt: 0 }));
  return { articles, folders, files, state, changed };
}

/* ---------------- 搬家：数据库里的文章 → 工作区 ---------------- */

export interface MigrationPlanItem {
  id: string;
  /** 放到哪个文件夹（相对路径，空是根目录） */
  folder: string;
  name: string;
}

/**
 * 老版本的文件夹（localStorage 里的列表，id + parentId）换成工作区里的相对路径。
 * 同一层重名的文件夹在名字后面加序号；循环引用的当作最外层。
 */
export function folderPaths(folders: Folder[]): Map<string, string> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const paths = new Map<string, string>();
  const used = new Map<string, Set<string>>();
  const pathOf = (id: string, trail: Set<string> = new Set()): string => {
    const known = paths.get(id);
    if (known !== undefined) return known;
    const folder = byId.get(id);
    if (!folder) return '';
    const parent = folder.parentId && byId.has(folder.parentId) && !trail.has(folder.parentId) ? pathOf(folder.parentId, new Set([...trail, id])) : '';
    const siblings = used.get(parent) ?? new Set<string>();
    used.set(parent, siblings);
    const base = fileNameFor(folder.name) === '未命名文章' ? '文件夹' : fileNameFor(folder.name);
    let name = base;
    for (let n = 2; siblings.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    siblings.add(name.toLowerCase());
    const path = joinPath(parent, name);
    paths.set(id, path);
    return path;
  };
  for (const folder of folders) pathOf(folder.id);
  return paths;
}
