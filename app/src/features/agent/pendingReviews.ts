/**
 * 没审完的 Agent 改动，按文章记在本机：切到别的文章、关掉萝卜再打开，回来都能接着审。
 *
 * 正文里放的已经是改后的版本（文章库照常保存）；这里记的是「改之前」那一份（审阅时已经采用的几处
 * 也算进去），以及还剩几处没决定，用来在文章列表上显示「待审 N」。
 */
export interface PendingReview {
  /** 改之前的正文（已采用的几处算进去） */
  original: string;
  /** 还剩几处没决定；刚开始还没算出来时是 -1 */
  left: number;
  updatedAt: number;
}

const KEY = 'luobo_pending_reviews';

function loadAll(): Record<string, PendingReview> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function saveAll(all: Record<string, PendingReview>) {
  try {
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all));
    else localStorage.removeItem(KEY);
  } catch { /* 存不下就只在这次打开时有效 */ }
}

export function getPendingReview(articleId: string | undefined): PendingReview | null {
  if (!articleId) return null;
  const item = loadAll()[articleId];
  return item && typeof item.original === 'string' ? item : null;
}

export function savePendingReview(articleId: string | undefined, original: string, left: number) {
  if (!articleId) return;
  const all = loadAll();
  all[articleId] = { original, left, updatedAt: Date.now() };
  saveAll(all);
}

export function clearPendingReview(articleId: string | undefined) {
  if (!articleId) return;
  const all = loadAll();
  if (!(articleId in all)) return;
  delete all[articleId];
  saveAll(all);
}

/** 文章列表上的「待审 N」：文章 id → 还剩几处（-1 表示有、但还没数） */
export function pendingReviewCounts(): Record<string, number> {
  return Object.fromEntries(Object.entries(loadAll()).map(([id, item]) => [id, typeof item.left === 'number' ? item.left : -1]));
}
