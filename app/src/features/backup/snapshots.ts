/**
 * 导入备份前自动留的底：当时的全部数据（文章、历史版本、设置含密钥、Skill 文件夹），只留最近 5 份。
 * 桌面版存在应用数据目录的「导入前留底」文件夹（src-tauri/src/snapshots.rs），可以在文件管理器里打开；
 * 网页版写不了硬盘，存在浏览器自己的数据库里。
 *
 * 本机图片不进留底：导入只会新增图片（同名不同内容会换名字），不会改掉本机已有的。
 */
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface SnapshotInfo { name: string; bytes: number }

export interface SnapshotBridge {
  save(name: string, json: string): Promise<Result<void>>;
  list(): Promise<Result<SnapshotInfo[]>>;
  read(name: string): Promise<Result<string>>;
  openDir(): Promise<Result<void>>;
}

export const KEEP_SNAPSHOTS = 5;

export function getSnapshotBridge(): SnapshotBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.snapshots ?? null : null;
}

/** 「2026-12-15 10-32-05.json」：名字就是时间，按名字排就是按时间排 */
export function snapshotName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.json`;
}

/** 给人看：「12月15日 10:32」 */
export function snapshotLabel(name: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})/.exec(name);
  return match ? `${Number(match[2])}月${Number(match[3])}日 ${match[4]}:${match[5]}` : name.replace(/\.json$/, '');
}

const unwrap = async <T,>(promise: Promise<Result<T>>): Promise<T> => {
  const result = await promise;
  if (!result.ok) throw new Error(result.error);
  return result.data;
};

/* ---------------- 网页版：浏览器数据库 ---------------- */

const DB = 'luobo-import-snapshots';
const STORE = 'snapshots';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'name' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('打不开浏览器数据库'));
  });
}

function requestOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('浏览器数据库出错'));
  });
}

const browserStore: Omit<SnapshotBridge, 'openDir'> = {
  async save(name, json) {
    try {
      const db = await openDb();
      await requestOf(db.transaction(STORE, 'readwrite').objectStore(STORE).put({ name, json }));
      const names = ((await requestOf(db.transaction(STORE).objectStore(STORE).getAllKeys())) as string[]).sort().reverse();
      const tx = db.transaction(STORE, 'readwrite');
      names.slice(KEEP_SNAPSHOTS).forEach((old) => tx.objectStore(STORE).delete(old));
      return { ok: true, data: undefined };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
  async list() {
    try {
      const db = await openDb();
      const rows = (await requestOf(db.transaction(STORE).objectStore(STORE).getAll())) as Array<{ name: string; json: string }>;
      return { ok: true, data: rows.map((row) => ({ name: row.name, bytes: new Blob([row.json]).size })).sort((a, b) => b.name.localeCompare(a.name)) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
  async read(name) {
    try {
      const db = await openDb();
      const row = (await requestOf(db.transaction(STORE).objectStore(STORE).get(name))) as { json: string } | undefined;
      return row ? { ok: true, data: row.json } : { ok: false, error: '这份留底不见了' };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  },
};

const store = () => getSnapshotBridge() ?? browserStore;

export const saveSnapshot = (name: string, json: string) => unwrap(store().save(name, json));
export const listSnapshots = () => unwrap(store().list());
export const readSnapshot = (name: string) => unwrap(store().read(name));
/** 只有桌面版能打开文件夹 */
export const canOpenSnapshotDir = () => Boolean(getSnapshotBridge());
export const openSnapshotDir = () => unwrap(getSnapshotBridge()!.openDir());

/* ---------------- 每份留底之后那次导入新增了哪些文章 ---------------- */

const ADDED_KEY = 'luobo_snapshot_added_v1';

/** 撤销导入时，只删那次导入新增的文章（之后自己新建的不动） */
export function rememberAddedByImport(name: string, ids: string[], storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
  try {
    const map = JSON.parse(storage.getItem(ADDED_KEY) || '{}') as Record<string, string[]>;
    map[name] = ids;
    for (const key of Object.keys(map).sort().reverse().slice(KEEP_SNAPSHOTS)) delete map[key];
    storage.setItem(ADDED_KEY, JSON.stringify(map));
  } catch {
    // 记不下来：撤销时就不删新增的文章，只把原有的改回去
  }
}

export function addedByImport(name: string, storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  try {
    const ids = (JSON.parse(storage.getItem(ADDED_KEY) || '{}') as Record<string, unknown>)[name];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** 留底、撤销时不该被覆盖的键（它记的就是留底本身） */
export const SNAPSHOT_BOOKKEEPING_KEYS = [ADDED_KEY];
