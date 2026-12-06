/**
 * 格式工具栏背后的编辑操作。只依赖 EditorState，返回一次事务的内容，不碰界面，方便测试。
 *
 * 和 Mars 的做法相比多做了几件事：
 * - 再点一次就取消（加粗、引用、列表、标题都能来回切）；
 * - 行首格式作用于选中的每一行，而不只是光标所在那行；
 * - 标题换级别时替换原来的 #，不会叠出「## # 标题」；
 * - 插入代码块、表格、分割线、组件时前后自动补空行，单独成段。
 */
import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';

/** 加粗 / 斜体 / 行内代码 / 删除线：给选区两边加标记；已经加过就去掉 */
export function toggleWrap(state: EditorState, marker: string): TransactionSpec {
  return state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to);
    // 选区本身带着标记
    if (text.length >= marker.length * 2 && text.startsWith(marker) && text.endsWith(marker)) {
      const inner = text.slice(marker.length, text.length - marker.length);
      return { changes: { from: range.from, to: range.to, insert: inner }, range: EditorSelection.range(range.from, range.from + inner.length) };
    }
    // 标记在选区外面
    const before = state.sliceDoc(range.from - marker.length, range.from);
    const after = state.sliceDoc(range.to, range.to + marker.length);
    if (before === marker && after === marker) {
      return {
        changes: [{ from: range.from - marker.length, to: range.from }, { from: range.to, to: range.to + marker.length }],
        range: EditorSelection.range(range.from - marker.length, range.to - marker.length),
      };
    }
    return {
      changes: { from: range.from, to: range.to, insert: `${marker}${text}${marker}` },
      range: range.empty
        ? EditorSelection.cursor(range.from + marker.length)
        : EditorSelection.range(range.from + marker.length, range.to + marker.length),
    };
  });
}

/** 选区覆盖的每一行（去重，按顺序） */
function selectedLines(state: EditorState) {
  const lines = new Map<number, { from: number; text: string }>();
  for (const range of state.selection.ranges) {
    for (let pos = range.from; pos <= range.to;) {
      const line = state.doc.lineAt(pos);
      lines.set(line.number, { from: line.from, text: line.text });
      if (line.to >= range.to) break;
      pos = line.to + 1;
    }
  }
  return [...lines.values()];
}

const PREFIX_PATTERNS: Record<string, RegExp> = {
  quote: /^>\s?/,
  bullet: /^[-*+]\s+/,
  ordered: /^\d+[.)]\s+/,
  heading: /^#{1,6}\s+/,
};

/**
 * 行首格式：引用、无序列表、有序列表。
 * 选中的行全都已经是这种格式时就去掉；否则统一加上（先去掉别的列表 / 引用前缀，避免叠加）。
 * 有序列表按行自动编号。空行跳过。
 */
export function toggleLinePrefix(state: EditorState, kind: 'quote' | 'bullet' | 'ordered'): TransactionSpec {
  const all = selectedLines(state);
  // 多行时跳过空行（段落之间的空行不该变成「- 」）
  const lines = all.length === 1 ? all : all.filter((line) => line.text.trim());
  const pattern = PREFIX_PATTERNS[kind];
  const allHave = lines.length > 0 && lines.every((line) => pattern.test(line.text));
  let number = 0;
  const changes = lines.map((line) => {
    const existing = /^(>\s?|[-*+]\s+|\d+[.)]\s+)/.exec(line.text)?.[0] ?? '';
    if (allHave) return { from: line.from, to: line.from + (pattern.exec(line.text)?.[0].length ?? 0), insert: '' };
    number++;
    const prefix = kind === 'quote' ? '> ' : kind === 'bullet' ? '- ' : `${number}. `;
    return { from: line.from, to: line.from + existing.length, insert: prefix };
  });
  return { changes, scrollIntoView: true };
}

/** 标题：设成第 level 级；已经是这一级就取消标题 */
export function setHeading(state: EditorState, level: number): TransactionSpec {
  const marks = '#'.repeat(level);
  const lines = selectedLines(state);
  const allSame = lines.every((line) => new RegExp(`^${marks}\\s`).test(line.text));
  const changes = lines.map((line) => {
    const existing = PREFIX_PATTERNS.heading.exec(line.text)?.[0] ?? '';
    return { from: line.from, to: line.from + existing.length, insert: allSame ? '' : `${marks} ` };
  });
  return { changes, scrollIntoView: true };
}

/**
 * 在光标处插入一个块，前后补足空行让它单独成段。
 * cursorOffset：插入后光标落在块内的位置（相对块开头）；不给就放在块末尾。
 */
export function insertBlock(state: EditorState, block: string, cursorOffset?: number): TransactionSpec {
  const { from, to } = state.selection.main;
  const before = state.sliceDoc(Math.max(0, from - 2), from);
  const after = state.sliceDoc(to, to + 2);
  const lead = from === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = to >= state.doc.length ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const insert = lead + block + tail;
  const anchor = from + lead.length + (cursorOffset ?? block.length);
  return { changes: { from, to, insert }, selection: { anchor }, scrollIntoView: true };
}

/** 链接：有选中文字就当链接文字，然后选中网址占位，直接粘贴就行 */
export function insertLink(state: EditorState): TransactionSpec {
  const { from, to } = state.selection.main;
  const text = state.sliceDoc(from, to) || '链接文字';
  const insert = `[${text}](https://)`;
  const urlStart = from + text.length + 3;
  return {
    changes: { from, to, insert },
    selection: from === to
      ? { anchor: from + 1, head: from + 1 + text.length }
      : { anchor: urlStart, head: urlStart + 'https://'.length },
    scrollIntoView: true,
  };
}

export const TABLE_TEMPLATE = '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |';
export const CODE_TEMPLATE = '```\n\n```';
