import { StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { getChunks, getOriginalDoc, type Chunk } from '@codemirror/merge';
import { FACT_LABEL, clipFact, findKeyChanges, type KeyChange } from '../../ai/keyFacts';

/**
 * 审阅 AI 改动时，把碰到关键内容（日期、时间、数字、引语、书名、引用）的改动单独标出来：
 * 那一块左边一条橙线、顶上一个「⚠ 关键内容 N 处」，被改的字用橙框圈出来。
 * 每次采用 / 撤回后重新算，已经处理掉的就不再提醒。
 */
export interface ReviewKeyChange extends KeyChange {
  /** 属于第几处改动 */
  chunk: number;
}

interface KeyState {
  chunks: readonly Chunk[] | null;
  changes: ReviewKeyChange[];
  deco: DecorationSet;
}

class GoneWidget extends WidgetType {
  readonly change: KeyChange;
  constructor(change: KeyChange) { super(); this.change = change; }
  eq(other: GoneWidget) { return other.change.before === this.change.before && other.change.fromB === this.change.fromB; }
  toDOM() {
    const mark = document.createElement('span');
    mark.className = 'cm-key-gone';
    mark.textContent = '⚠';
    mark.title = `这里删掉了${FACT_LABEL[this.change.kind]}：${clipFact(this.change.before, 40)}`;
    return mark;
  }
  ignoreEvent() { return false; }
}

const NONE: ReviewKeyChange[] = [];
const factMark = Decoration.mark({ class: 'cm-key-fact' });
const keyLine = Decoration.line({ class: 'cm-key-line' });

function compute(state: EditorState): KeyState {
  const info = getChunks(state);
  if (!info) return { chunks: null, changes: NONE, deco: Decoration.none };
  const original = getOriginalDoc(state);
  const doc = state.doc;
  const changes: ReviewKeyChange[] = [];
  const ranges: Range<Decoration>[] = [];
  info.chunks.forEach((chunk, index) => {
    // 每处改动本来就是整行（toA / toB 可能比正文长一位）
    const fromA = chunk.fromA;
    const toA = Math.min(chunk.toA, original.length);
    const fromB = chunk.fromB;
    const toB = Math.min(chunk.toB, doc.length);
    const found = findKeyChanges(original.sliceString(fromA, toA), doc.sliceString(fromB, toB));
    if (!found.length) return;
    for (const change of found) {
      const hit: ReviewKeyChange = { ...change, fromA: change.fromA + fromA, toA: change.toA + fromA, fromB: change.fromB + fromB, toB: change.toB + fromB, chunk: index };
      changes.push(hit);
      if (hit.toB > hit.fromB) ranges.push(factMark.range(hit.fromB, hit.toB));
      else ranges.push(Decoration.widget({ widget: new GoneWidget(hit), side: 1 }).range(hit.fromB));
    }
    // 这一块里改动过的行：左边一条橙线
    if (chunk.toB > chunk.fromB) {
      const last = doc.lineAt(Math.max(chunk.fromB, Math.min(chunk.toB - 1, doc.length))).number;
      for (let line = doc.lineAt(chunk.fromB).number; line <= last; line++) ranges.push(keyLine.range(doc.line(line).from));
    }
  });
  return { chunks: info.chunks, changes, deco: Decoration.set(ranges, true) };
}

export const keyFactField = StateField.define<KeyState>({
  create: compute,
  update(value, tr) {
    const chunks = getChunks(tr.state)?.chunks ?? null;
    if (chunks === value.chunks) return value;
    return compute(tr.state);
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.deco),
});

/** 当前还没处理的关键内容改动（没在审阅时为空） */
export function reviewKeyChanges(state: EditorState): ReviewKeyChange[] {
  return state.field(keyFactField, false)?.changes ?? NONE;
}

/**
 * 删掉的字和「采用 / 撤回」按钮都在 merge 自己画的部件里，装饰够不到：
 * 画完之后再给碰到关键内容的那几块加上标签、把删掉的关键字圈出来。
 */
const chunkBadges = ViewPlugin.fromClass(class {
  constructor(view: EditorView) { this.schedule(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged || update.startState.field(keyFactField, false) !== update.state.field(keyFactField, false)) this.schedule(update.view);
  }
  schedule(view: EditorView) {
    view.requestMeasure({ key: 'key-fact-badges', read: () => null, write: () => paint(view) });
  }
});

function chunkAt(chunks: readonly Chunk[], pos: number): number {
  return chunks.findIndex((chunk) => pos >= chunk.fromB && pos <= Math.max(chunk.fromB, chunk.toB));
}

function paint(view: EditorView) {
  const state = view.state.field(keyFactField, false);
  const root = view.contentDOM;
  root.querySelectorAll('.cm-key-chunk').forEach((el) => el.classList.remove('cm-key-chunk'));
  root.querySelectorAll('.cm-key-badge').forEach((el) => el.remove());
  root.querySelectorAll('.cm-key-del').forEach((el) => el.classList.remove('cm-key-del'));
  if (!state?.chunks || !state.changes.length) return;
  const perChunk = new Map<number, ReviewKeyChange[]>();
  for (const change of state.changes) perChunk.set(change.chunk, [...(perChunk.get(change.chunk) ?? []), change]);
  const posOf = (el: Element) => { try { return view.posAtDOM(el); } catch { return -1; } };

  root.querySelectorAll('.cm-deletedChunk').forEach((el) => {
    const index = chunkAt(state.chunks!, posOf(el));
    const hits = perChunk.get(index);
    if (!hits) return;
    el.classList.add('cm-key-chunk');
    const badge = document.createElement('span');
    badge.className = 'cm-key-badge';
    badge.textContent = `⚠ 关键内容 ${hits.length} 处`;
    badge.title = hits.map((hit) => `${FACT_LABEL[hit.kind]}：${clipFact(hit.before, 30)} → ${hit.after ? clipFact(hit.after, 30) : '删掉了'}`).join('\n');
    el.prepend(badge);
  });

  root.querySelectorAll('del.cm-deletedText, .cm-deletedChunk del').forEach((el) => {
    const text = el.textContent?.trim() ?? '';
    if (!text) return;
    const hits = perChunk.get(chunkAt(state.chunks!, posOf(el)));
    if (hits?.some((hit) => text.includes(hit.before) || (text.length >= 2 && hit.before.includes(text)))) el.classList.add('cm-key-del');
  });
}

export const keyFactReview = [keyFactField, chunkBadges];
