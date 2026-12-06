import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorSelection, EditorState, type TransactionSpec } from '@codemirror/state';
import { insertBlock, insertLink, setHeading, toggleLinePrefix, toggleWrap, TABLE_TEMPLATE } from '../src/components/editor/formatCommands';

/** 文本里用 [ ] 标出选区，| 标出光标 */
function stateOf(marked: string) {
  const anchor = marked.indexOf('[') >= 0 ? marked.indexOf('[') : marked.indexOf('|');
  const text = marked.replace(/[[\]|]/g, '');
  const head = marked.indexOf(']') >= 0 ? marked.indexOf(']') - 1 : anchor;
  return EditorState.create({ doc: text, selection: EditorSelection.single(anchor, head) });
}
const apply = (state: EditorState, spec: (s: EditorState) => TransactionSpec) => state.update(spec(state)).state;
const show = (state: EditorState) => {
  const { from, to } = state.selection.main;
  const doc = state.doc.toString();
  return from === to ? `${doc.slice(0, from)}|${doc.slice(from)}` : `${doc.slice(0, from)}[${doc.slice(from, to)}]${doc.slice(to)}`;
};

test('wrapping toggles on and off, with or without a selection', () => {
  const bold = apply(stateOf('看[重点]内容'), (s) => toggleWrap(s, '**'));
  assert.equal(show(bold), '看**[重点]**内容');
  assert.equal(show(apply(bold, (s) => toggleWrap(s, '**'))), '看[重点]内容', '再点一次取消');
  assert.equal(show(apply(stateOf('看[**重点**]内容'), (s) => toggleWrap(s, '**'))), '看[重点]内容');
  assert.equal(show(apply(stateOf('写|'), (s) => toggleWrap(s, '`'))), '写`|`');
});

test('line prefixes apply to every selected line and toggle off', () => {
  const list = apply(stateOf('[第一\n\n第二\n第三]'), (s) => toggleLinePrefix(s, 'bullet'));
  assert.equal(list.doc.toString(), '- 第一\n\n- 第二\n- 第三', '空行不加前缀');
  const ordered = apply(stateOf('[- 第一\n- 第二]'), (s) => toggleLinePrefix(s, 'ordered'));
  assert.equal(ordered.doc.toString(), '1. 第一\n2. 第二', '无序换成有序，并按行编号');
  const quote = apply(stateOf('[> 甲\n> 乙]'), (s) => toggleLinePrefix(s, 'quote'));
  assert.equal(quote.doc.toString(), '甲\n乙');
});

test('headings replace the existing level instead of stacking', () => {
  assert.equal(apply(stateOf('标|题'), (s) => setHeading(s, 2)).doc.toString(), '## 标题');
  assert.equal(apply(stateOf('### 标|题'), (s) => setHeading(s, 1)).doc.toString(), '# 标题');
  assert.equal(apply(stateOf('## 标|题'), (s) => setHeading(s, 2)).doc.toString(), '标题', '同级再点取消');
});

test('blocks get their own paragraph and put the caret inside', () => {
  const table = apply(stateOf('上文|下文'), (s) => insertBlock(s, TABLE_TEMPLATE, TABLE_TEMPLATE.indexOf('|  |') + 2));
  assert.equal(table.doc.toString(), `上文\n\n${TABLE_TEMPLATE}\n\n下文`);
  const caretLine = table.doc.lineAt(table.selection.main.head);
  assert.equal(caretLine.text, '|  |  |  |', '光标在第一行内容格里');
  assert.equal(table.selection.main.head - caretLine.from, 2);
  const rule = apply(stateOf('段落\n\n|'), (s) => insertBlock(s, '---'));
  assert.equal(rule.doc.toString(), '段落\n\n---\n');
});

test('links use the selected text and select the URL placeholder', () => {
  assert.equal(show(apply(stateOf('看[官网]'), insertLink)), '看[官网]([https://])');
  assert.equal(show(apply(stateOf('|'), insertLink)), '[[链接文字]](https://)');
});
