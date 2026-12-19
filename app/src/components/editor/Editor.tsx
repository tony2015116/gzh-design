/**
 * Markdown 编辑区（CodeMirror 6）。
 *
 * 换掉 textarea 带来的：Markdown 语法高亮、Ctrl+F 搜索替换、可靠的撤销、长文流畅（只渲染可见部分）、
 * 自动折行后行号仍然对齐。对外只暴露 EditorHandle 这几个操作，工作台不直接碰 CodeMirror。
 *
 * 受控方式：value 变了（导入、AI 改写、切换文章）就整体替换文档，这次替换不进撤销记录，
 * 免得 Ctrl+Z 把一篇文章撤回成上一篇；用户自己的输入照常可以撤销。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Annotation, Compartment, EditorState, RangeSetBuilder, Transaction } from '@codemirror/state';
import { getChunks, getOriginalDoc, goToNextChunk, goToPreviousChunk, unifiedMergeView } from '@codemirror/merge';
import { keyFactReview, reviewKeyChanges, type ReviewKeyChange } from './keyFactReview';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { insertBlock, insertLink, setHeading, toggleLinePrefix, toggleWrap } from './formatCommands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { insertImages, pickImageFiles, type EditorAdapter } from '../../features/images/insertImages';
import type { SyncEditor } from '../../features/layout/scrollSync';
import { GALLERY_DRAG_TYPE } from '../../features/gallery/dragType';
import { richPasteToMarkdown } from '../../features/import/pasteHtml';

export interface EditorHandle extends SyncEditor {
  getValue(): string;
  focus(): void;
  /** 选中 [from, to) */
  select(from: number, to: number): void;
  /** 跳到第 line 行（1 起）并选中整行，滚到可视区上方三分之一处 */
  selectLine(line: number): void;
  scrollToTop(): void;
  /** 工具栏上的格式操作 */
  format(action: FormatAction): void;
  /** 在光标处插入一段（单独成段，比如图库里的图片） */
  insertBlock(text: string): void;
  /** 审阅改动时跳到下一处 / 上一处 */
  nextChange(): void;
  prevChange(): void;
  /** 审阅中：已经采用的几处算进去之后的「改之前」正文；不在审阅时为 null */
  reviewOriginal(): string | null;
}

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  onScroll?: () => void;
  /** 图片没能传到 PicGo 图床时通知用户（正文里不会留下这张图） */
  onUploadError?: (name: string, reason: string) => void;
  /** 显示行号（默认显示）；只影响编辑器自己 */
  showLineNumbers?: boolean;
  /**
   * 审阅改动：给出改之前的正文，编辑器里把删掉的标红、新加的标绿，每处都能「采用 / 撤回」。
   * 文档本身就是改后的版本；撤回一处就把那一处改回原样。
   */
  reviewOriginal?: string | null;
  /** 审阅时还剩几处没决定（每次变化都回调） */
  onReviewLeft?: (count: number) => void;
  /** 审阅时还没处理的关键内容改动（日期、数字、引语…），每次变化都回调 */
  onKeyChanges?: (changes: ReviewKeyChange[]) => void;
}

/** 文档顶部到滚动区内容顶部的距离（上内边距）；lineBlock 的坐标从文档顶部算起，加上它就是 scrollTop 坐标 */
const contentOffset = (view: EditorView) => view.documentTop - view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.scrollTop;

/** 来自外部（value 属性）的整体替换，不回调 onChange */
const External = Annotation.define<boolean>();

/* ---------------- 外观 ---------------- */

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', color: 'var(--wb-text)', backgroundColor: 'var(--wb-surface)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace',
    lineHeight: '26px',
    overflow: 'auto',
  },
  '.cm-content': { padding: '22px 24px 22px 8px', caretColor: 'var(--wb-text)' },
  '.cm-gutters': { backgroundColor: 'var(--wb-surface)', border: 'none', color: '#b5c4ba', fontSize: '11px' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 14px', minWidth: '34px' },
  '.cm-activeLine': { backgroundColor: 'rgba(16, 120, 92, 0.045)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(16, 120, 92, 0.18) !important' },
  '.cm-placeholder': { color: '#9ca3af' },
  '.cm-searchMatch': { backgroundColor: 'rgba(250, 204, 21, 0.35)' },
  '.cm-searchMatch-selected': { backgroundColor: 'rgba(250, 204, 21, 0.7)' },
  '.cm-panels': { backgroundColor: 'var(--wb-surface)', color: 'var(--wb-text)' },
  '.cm-panels-top': { borderBottom: '1px solid rgba(0, 0, 0, 0.08)' },
  '.cm-dataurl': { color: '#9ca3af', fontStyle: 'italic', cursor: 'default' },
});

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: '700', color: '#0f6e54' },
  { tag: [tags.heading2, tags.heading3], fontWeight: '700', color: '#147a5e' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '600', color: '#1f8a6b' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: '#2563eb' },
  { tag: tags.quote, color: '#6b7280' },
  { tag: tags.monospace, color: '#b45309' },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: '#9ca3af' },
  { tag: [tags.angleBracket, tags.tagName, tags.attributeName], color: '#7c3aed' },
  { tag: tags.attributeValue, color: '#0f766e' },
]);

/* ---------------- 旧文章里的 Base64 图片：折叠成一小段提示 ---------------- */

class DataUrlWidget extends WidgetType {
  readonly size: number;
  constructor(size: number) { super(); this.size = size; }
  eq(other: DataUrlWidget) { return other.size === this.size; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-dataurl';
    const kb = (this.size * 0.75) / 1024;
    span.textContent = `data:…（Base64 图片约 ${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`}，可在「文章图片」里传到 PicGo）`;
    return span;
  }
  ignoreEvent() { return false; }
}

const DATA_URL = /data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=\s]{200,}/g;

function foldDataUrls(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    // 超长的单行要整行扫，visibleRanges 可能只截了其中一段
    const start = Math.max(view.state.doc.lineAt(from).from, last);
    const end = view.state.doc.lineAt(to).to;
    if (end <= start) continue;
    const text = view.state.sliceDoc(start, end);
    for (const match of text.matchAll(DATA_URL)) {
      const at = start + match.index!;
      builder.add(at, at + match[0].length, Decoration.replace({ widget: new DataUrlWidget(match[0].length) }));
    }
    last = end;
  }
  return builder.finish();
}

const dataUrlFolding = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = foldDataUrls(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = foldDataUrls(update.view);
  }
}, { decorations: (plugin) => plugin.decorations });

/* ---------------- 格式操作（工具栏和快捷键共用） ---------------- */

export type FormatAction =
  | { type: 'wrap'; marker: string }
  | { type: 'heading'; level: number }
  | { type: 'prefix'; kind: 'quote' | 'bullet' | 'ordered' }
  | { type: 'block'; text: string; cursorOffset?: number }
  | { type: 'link' }
  | { type: 'undo' }
  | { type: 'redo' };

function applyFormat(view: EditorView, action: FormatAction) {
  const { state } = view;
  switch (action.type) {
    case 'wrap': view.dispatch(state.update(toggleWrap(state, action.marker), { userEvent: 'input.format' })); break;
    case 'heading': view.dispatch(state.update(setHeading(state, action.level), { userEvent: 'input.format' })); break;
    case 'prefix': view.dispatch(state.update(toggleLinePrefix(state, action.kind), { userEvent: 'input.format' })); break;
    case 'block': view.dispatch(state.update(insertBlock(state, action.text, action.cursorOffset), { userEvent: 'input.format' })); break;
    case 'link': view.dispatch(state.update(insertLink(state), { userEvent: 'input.format' })); break;
    case 'undo': undo(view); break;
    case 'redo': redo(view); break;
  }
  view.focus();
}

const formatKey = (action: FormatAction) => (view: EditorView) => { applyFormat(view, action); return true; };

/* ---------------- 中文界面文字 ---------------- */

const phrases = EditorState.phrases.of({
  Find: '查找',
  Replace: '替换为',
  next: '下一个',
  previous: '上一个',
  all: '全部',
  'match case': '区分大小写',
  'by word': '全词匹配',
  regexp: '正则',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭',
  'current match': '当前匹配',
  'on line': '在第几行',
  'Go to line': '跳到行',
  go: '跳转',
});

/** 每处改动旁边的两个按钮 */
function reviewButton(type: 'accept' | 'reject', action: (event: MouseEvent) => void): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `cm-review-btn is-${type}`;
  button.textContent = type === 'accept' ? '采用' : '撤回';
  button.title = type === 'accept' ? '保留这处改动' : '这处改回原样';
  button.onmousedown = (event) => { event.preventDefault(); action(event); };
  return button;
}

export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor({ value, onChange, onScroll, onUploadError, showLineNumbers = true, reviewOriginal = null, onReviewLeft, onKeyChanges }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // 回调放进 ref：编辑器只创建一次，但总能调到最新的回调
  const callbacks = useRef({ onChange, onScroll, onUploadError, onReviewLeft, onKeyChanges });
  useEffect(() => { callbacks.current = { onChange, onScroll, onUploadError, onReviewLeft, onKeyChanges }; });
  const keyChanges = useRef<ReviewKeyChange[]>([]);
  const review = useRef(new Compartment());
  const reviewLeft = useRef(-1);
  const initialValue = useRef(value);
  const initialLineNumbers = useRef(showLineNumbers);
  const gutter = useRef(new Compartment());
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const adapter = (view: EditorView): EditorAdapter => ({
      getValue: () => view.state.doc.toString(),
      replaceRange: (from, to, insert) => view.dispatch({ changes: { from, to, insert }, userEvent: 'input' }),
    });
    const onError = (name: string, reason: string) => callbacks.current.onUploadError?.(name, reason);

    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initialValue.current,
        extensions: [
          gutter.current.of(initialLineNumbers.current ? lineNumbers() : []),
          review.current.of([]),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          markdown(),
          syntaxHighlighting(markdownHighlight),
          search({ top: true }),
          placeholder('在此输入 Markdown...'),
          phrases,
          theme,
          dataUrlFolding,
          EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false' }),
          keymap.of([
            { key: 'Mod-b', run: formatKey({ type: 'wrap', marker: '**' }) },
            { key: 'Mod-i', run: formatKey({ type: 'wrap', marker: '*' }) },
            { key: 'Mod-e', run: formatKey({ type: 'wrap', marker: '`' }) },
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            // 审阅中：采用 / 撤回一处后报告还剩几处
            const chunks = getChunks(update.state);
            const left = chunks ? chunks.chunks.length : -1;
            if (left !== reviewLeft.current) {
              reviewLeft.current = left;
              if (left >= 0) callbacks.current.onReviewLeft?.(left);
            }
            const facts = reviewKeyChanges(update.state);
            if (facts !== keyChanges.current) {
              keyChanges.current = facts;
              callbacks.current.onKeyChanges?.(facts);
            }
            if (!update.docChanged) return;
            if (update.transactions.some((tr) => tr.annotation(External))) return;
            callbacks.current.onChange(update.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            paste(event, view) {
              const data = event.clipboardData;
              // 从网页、公众号、文档复制的富文本：转成 Markdown 再粘，标题、加粗、链接、图片、列表都保留。
              // 有纯文本才算文字内容（只复制一张图片时纯文本是空的，走下面的图片流程）
              const plain = data?.getData('text/plain') ?? '';
              const markdown = plain.trim() ? richPasteToMarkdown(data?.getData('text/html') ?? '', plain) : null;
              if (markdown) {
                event.preventDefault();
                const { from, to } = view.state.selection.main;
                view.dispatch({
                  changes: { from, to, insert: markdown },
                  selection: { anchor: from + markdown.length },
                  scrollIntoView: true,
                  userEvent: 'input.paste',
                });
                return true;
              }
              const files = pickImageFiles(data?.files);
              if (!files.length) return false;
              event.preventDefault();
              const { from, to } = view.state.selection.main;
              void insertImages(files, adapter(view), from, to, { onError });
              return true;
            },
            dragover(event) {
              const types = Array.from(event.dataTransfer?.types ?? []);
              if (types.includes(GALLERY_DRAG_TYPE)) { event.preventDefault(); return true; }
              if (!types.includes('Files')) return false;
              event.preventDefault();
              setDragging(true);
              return true;
            },
            dragleave() { setDragging(false); return false; },
            drop(event, view) {
              setDragging(false);
              const block = event.dataTransfer?.getData(GALLERY_DRAG_TYPE);
              if (block) {
                event.preventDefault();
                const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
                view.dispatch({ selection: { anchor: at } });
                view.dispatch(insertBlock(view.state, block));
                view.focus();
                return true;
              }
              const files = pickImageFiles(event.dataTransfer?.files);
              if (!files.length) return false;
              event.preventDefault();
              view.focus();
              const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
              void insertImages(files, adapter(view), at, at, { onError });
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    const scroller = view.scrollDOM;
    const handleScroll = () => callbacks.current.onScroll?.();
    scroller.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', handleScroll);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: gutter.current.reconfigure(showLineNumbers ? lineNumbers() : []) });
  }, [showLineNumbers]);

  // 外部改了正文（导入、AI 改写、切换文章）：整体替换，不进撤销记录
  // （必须写在审阅那个 effect 前面：先换成改后的正文，再和原文比）
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    const head = Math.min(view.state.selection.main.head, value.length);
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      selection: { anchor: head },
      annotations: [External.of(true), Transaction.addToHistory.of(false)],
    });
  }, [value]);

  // 开始 / 结束审阅
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    reviewLeft.current = -1;
    view.dispatch({
      effects: review.current.reconfigure(reviewOriginal === null ? [] : [unifiedMergeView({
        original: reviewOriginal,
        mergeControls: reviewButton,
        gutter: true,
        allowInlineDiffs: true,
        syntaxHighlightDeletions: false,
      }), keyFactReview]),
    });
    if (reviewOriginal !== null) {
      const first = getChunks(view.state)?.chunks[0];
      // 第一处改动在开头时滚到最上面（删掉的内容显示在第一行上方），否则把它放到中间
      if (first) {
        if (view.state.doc.lineAt(first.fromB).number <= 3) view.scrollDOM.scrollTo({ top: 0 });
        else view.dispatch({ effects: EditorView.scrollIntoView(first.fromB, { y: 'center' }) });
      }
    }
  }, [reviewOriginal]);

  useImperativeHandle(ref, () => ({
    get scroller() { return viewRef.current!.scrollDOM; },
    lineCount: () => viewRef.current?.state.doc.lines ?? 0,
    positionAt(scrollTop: number) {
      const view = viewRef.current;
      if (!view) return 0;
      const block = view.lineBlockAtHeight(Math.max(0, scrollTop - contentOffset(view)));
      const line = view.state.doc.lineAt(block.from).number - 1;
      const fraction = block.height > 0 ? (scrollTop - contentOffset(view) - block.top) / block.height : 0;
      return line + Math.min(1, Math.max(0, fraction));
    },
    scrollTopFor(position: number) {
      const view = viewRef.current;
      if (!view) return 0;
      const doc = view.state.doc;
      const line = Math.max(0, Math.min(doc.lines - 1, Math.floor(position)));
      const block = view.lineBlockAt(doc.line(line + 1).from);
      return block.top + (position - line) * block.height + contentOffset(view);
    },
    getValue: () => viewRef.current?.state.doc.toString() ?? '',
    focus: () => viewRef.current?.focus(),
    select(from: number, to: number) {
      const view = viewRef.current;
      if (!view) return;
      const length = view.state.doc.length;
      view.focus();
      view.dispatch({ selection: { anchor: Math.min(from, length), head: Math.min(to, length) }, scrollIntoView: true });
    },
    selectLine(line: number) {
      const view = viewRef.current;
      if (!view) return;
      const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      view.focus();
      view.dispatch({
        selection: { anchor: target.from, head: target.to },
        effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: view.scrollDOM.clientHeight / 3 }),
      });
    },
    scrollToTop() { viewRef.current?.scrollDOM.scrollTo({ top: 0 }); },
    format(action: FormatAction) { if (viewRef.current) applyFormat(viewRef.current, action); },
    insertBlock(text: string) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch(insertBlock(view.state, text));
      view.focus();
    },
    nextChange() { const view = viewRef.current; if (view) { goToNextChunk(view); view.focus(); } },
    prevChange() { const view = viewRef.current; if (view) { goToPreviousChunk(view); view.focus(); } },
    reviewOriginal() {
      const view = viewRef.current;
      if (!view || !getChunks(view.state)) return null;
      return getOriginalDoc(view.state).toString();
    },
  }), []);

  return <div ref={host} className="h-full w-full" data-editor data-dragging={dragging ? '' : undefined} data-gutter={showLineNumbers ? undefined : 'off'} />;
});
