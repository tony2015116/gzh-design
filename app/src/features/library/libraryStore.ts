import { versionsToPrune, type Article, type ArticleVersion } from './libraryModel';

/** IndexedDB 存储：比 localStorage 大得多，放得下多篇带图文章和历史版本。 */
const DB_NAME = 'gzh-library';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('当前环境不支持本地数据库')); return; }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('articles')) db.createObjectStore('articles', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('versions')) {
        const versions = db.createObjectStore('versions', { keyPath: 'id' });
        versions.createIndex('byArticle', 'articleId');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('打不开本地数据库'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('本地数据库写入失败'));
    tx.onabort = () => reject(tx.error ?? new Error('本地数据库写入被取消（可能是空间不够）'));
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listArticles(): Promise<Article[]> {
  const db = await openDb();
  const all = await result(db.transaction('articles').objectStore('articles').getAll() as IDBRequest<Article[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getArticle(id: string): Promise<Article | undefined> {
  const db = await openDb();
  return result(db.transaction('articles').objectStore('articles').get(id) as IDBRequest<Article | undefined>);
}

export async function putArticle(article: Article): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('articles', 'readwrite');
  tx.objectStore('articles').put(article);
  await done(tx);
}

export async function deleteArticle(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['articles', 'versions'], 'readwrite');
  tx.objectStore('articles').delete(id);
  const index = tx.objectStore('versions').index('byArticle');
  const keys = await result(index.getAllKeys(id));
  keys.forEach((key) => tx.objectStore('versions').delete(key));
  await done(tx);
}

/** 某篇文章的历史版本，从新到旧 */
export async function listVersions(articleId: string): Promise<ArticleVersion[]> {
  const db = await openDb();
  const all = await result(db.transaction('versions').objectStore('versions').index('byArticle').getAll(articleId) as IDBRequest<ArticleVersion[]>);
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

/** 存一个版本，并把超出上限的旧版本删掉 */
export async function addVersion(version: ArticleVersion): Promise<void> {
  const existing = await listVersions(version.articleId);
  if (existing[0]?.markdown === version.markdown) return;
  const prune = versionsToPrune([version, ...existing]);
  const db = await openDb();
  const tx = db.transaction('versions', 'readwrite');
  const store = tx.objectStore('versions');
  store.put(version);
  prune.forEach((id) => store.delete(id));
  await done(tx);
}

/** 备份用：整个文章库（文章 + 全部历史版本） */
export async function exportLibrary(): Promise<{ articles: Article[]; versions: ArticleVersion[] }> {
  const db = await openDb();
  const tx = db.transaction(['articles', 'versions']);
  const [articles, versions] = await Promise.all([
    result(tx.objectStore('articles').getAll() as IDBRequest<Article[]>),
    result(tx.objectStore('versions').getAll() as IDBRequest<ArticleVersion[]>),
  ]);
  return { articles, versions };
}

/** 恢复备份：在一个事务里写完，失败就整体不生效。clear 为 true 时先清空文章库 */
export async function importLibrary(articles: Article[], versions: ArticleVersion[], clear: boolean): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['articles', 'versions'], 'readwrite');
  if (clear) {
    tx.objectStore('articles').clear();
    tx.objectStore('versions').clear();
  }
  articles.forEach((article) => tx.objectStore('articles').put(article));
  versions.forEach((version) => tx.objectStore('versions').put(version));
  await done(tx);
}
