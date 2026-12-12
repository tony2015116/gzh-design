// 编辑器草稿的本地持久化，以及"被整篇覆盖前"的一份快照（用于撤销 AI 排版、导入覆盖、应用配图）。
// localStorage 可能不可用或写满（base64 图片很占空间），所有读写都要兜底。

import { draftKeys } from './draftScope';

export interface UndoSnapshot {
  label: string;
  markdown: string;
  savedAt: number;
}

export function loadDraft(): string | null {
  try {
    return localStorage.getItem(draftKeys().draft);
  } catch {
    return null;
  }
}

/* 草稿写不进去时（Base64 图片很占地方，localStorage 只有约 5MB）把旧草稿删掉并做个记号：
   否则下次启动会拿这份旧草稿去覆盖文章库（工作区）里更新的正文。 */
const DRAFT_STALE_KEY = 'gzh_editor_draft_stale';

/** 返回是否写入成功；失败通常是存储配额已满。草稿只是缓存，正文以文章库（工作区）为准 */
export function saveDraft(markdown: string): boolean {
  try {
    localStorage.setItem(draftKeys().draft, markdown);
    try { localStorage.removeItem(DRAFT_STALE_KEY); } catch { /* 记号删不掉不影响 */ }
    return true;
  } catch {
    try {
      localStorage.removeItem(draftKeys().draft);
      localStorage.setItem(DRAFT_STALE_KEY, '1');
    } catch { /* 存储不可用 */ }
    return false;
  }
}

/** 本机草稿是不是最新的正文；写满过一次之后就不可信，启动时以文章库为准 */
export function isDraftFresh(): boolean {
  try {
    return localStorage.getItem(DRAFT_STALE_KEY) !== '1' && localStorage.getItem(draftKeys().draft) !== null;
  } catch {
    return false;
  }
}

/**
 * 整篇替换正文时写草稿和撤销快照。都只是缓存：存不下就把快照只留在内存里、草稿标成过期，
 * 不拦着替换——正文会照常存进文章库（工作区的 .md 文件），替换前的内容也会存成历史版本。
 */
export function cacheReplace(next: string, snapshot: UndoSnapshot): void {
  saveUndoSnapshot(snapshot);
  saveDraft(next);
}

export function loadUndoSnapshot(): UndoSnapshot | null {
  try {
    const raw = localStorage.getItem(draftKeys().undo);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return typeof parsed?.markdown === 'string' && typeof parsed?.label === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveUndoSnapshot(snapshot: UndoSnapshot | null): void {
  try {
    if (snapshot) {
      localStorage.setItem(draftKeys().undo, JSON.stringify(snapshot));
    } else {
      localStorage.removeItem(draftKeys().undo);
    }
  } catch {
    /* 存不下时快照只保留在内存里，刷新后不可撤销；旧的那份要删掉，免得撤销到更早的内容 */
    try { localStorage.removeItem(draftKeys().undo); } catch { /* 存储不可用 */ }
  }
}
