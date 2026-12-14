/**
 * 编辑区上方的格式工具栏（参考 Mars 编辑器）：标题、加粗、斜体、行内代码 | 引用、无序 / 有序列表 |
 * 代码块、表格、链接、分割线、排版组件 | 撤销、重做。
 *
 * 萝卜不支持待办清单语法，那个位置换成了有序列表；多了一个「组件」菜单，
 * 一点就能插入信息卡片、总结卡片、封面这些萝卜特有的排版组件。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bold,
  Code,
  Hash,
  Heading,
  Italic,
  LayoutTemplate,
  Link,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  SquareCode,
  Table,
  Undo2,
} from 'lucide-react';
import type { FormatAction } from './Editor';
import { CODE_TEMPLATE, TABLE_TEMPLATE } from './formatCommands';
import { SYNTAX_DATA } from '../../features/editor/syntaxSnippets';
import { IS_MAC } from '../../features/commands/shortcuts';

const mod = IS_MAC ? '⌘' : 'Ctrl+';

const COMPONENT_GROUPS = ['高级排版组件', '整篇结构组件', '图片与图组'];

function Menu({ label, icon, children }: { label: string; icon: ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="md-toolbar-menu-root" ref={root}>
      <button type="button" className="md-toolbar-btn" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen((value) => !value)}>
        {icon}
      </button>
      {open && <div className="md-toolbar-menu" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

interface EditorToolbarProps {
  onFormat: (action: FormatAction) => void;
  /** 行号开关：只影响编辑器自己，不写进稿子里 */
  lineNumbers?: boolean;
  onLineNumbersChange?: (value: boolean) => void;
}

export function EditorToolbar({ onFormat, lineNumbers, onLineNumbersChange }: EditorToolbarProps) {
  const button = (key: string, title: string, icon: ReactNode, action: FormatAction) => (
    <button
      key={key}
      type="button"
      className="md-toolbar-btn"
      aria-label={title}
      title={title}
      // 不抢编辑器的焦点和选区
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onFormat(action)}
    >
      {icon}
    </button>
  );
  const divider = (key: string) => <span key={key} className="md-toolbar-divider" aria-hidden />;
  const size = 15;

  return (
    <div className="md-toolbar" role="toolbar" aria-label="Markdown 格式">
      <Menu label="标题" icon={<Heading size={size} />}>
        {(close) => [1, 2, 3, 4].map((level) => (
          <button key={level} type="button" role="menuitem" className="md-toolbar-menu-item"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { close(); onFormat({ type: 'heading', level }); }}>
            <span className="md-toolbar-menu-tag">H{level}</span>
            {['一级标题（文章大标题）', '二级标题（小节）', '三级标题', '四级标题'][level - 1]}
          </button>
        ))}
      </Menu>
      {button('bold', `加粗（${mod}B）`, <Bold size={size} />, { type: 'wrap', marker: '**' })}
      {button('italic', `斜体（${mod}I）`, <Italic size={size} />, { type: 'wrap', marker: '*' })}
      {button('code', `行内代码（${mod}E）`, <Code size={size} />, { type: 'wrap', marker: '`' })}
      {divider('d1')}
      {button('quote', '引用', <Quote size={size} />, { type: 'prefix', kind: 'quote' })}
      {button('bullet', '无序列表', <List size={size} />, { type: 'prefix', kind: 'bullet' })}
      {button('ordered', '有序列表', <ListOrdered size={size} />, { type: 'prefix', kind: 'ordered' })}
      {divider('d2')}
      {button('fence', '代码块', <SquareCode size={size} />, { type: 'block', text: CODE_TEMPLATE, cursorOffset: 4 })}
      {button('table', '表格', <Table size={size} />, { type: 'block', text: TABLE_TEMPLATE, cursorOffset: TABLE_TEMPLATE.indexOf('|  |') + 2 })}
      {button('link', '链接', <Link size={size} />, { type: 'link' })}
      {button('hr', '分割线', <Minus size={size} />, { type: 'block', text: '---' })}
      <Menu label="插入排版组件" icon={<LayoutTemplate size={size} />}>
        {(close) => SYNTAX_DATA.filter((group) => COMPONENT_GROUPS.includes(group.category)).map((group) => (
          <div key={group.category} role="group" aria-label={group.category}>
            <div className="md-toolbar-menu-group">{group.category}</div>
            {group.items.map((item) => (
              <button key={item.name} type="button" role="menuitem" className="md-toolbar-menu-item" title={item.desc}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => { close(); onFormat({ type: 'block', text: item.code }); }}>
                {item.name}
              </button>
            ))}
          </div>
        ))}
      </Menu>
      {divider('d3')}
      {button('undo', `撤销（${mod}Z）`, <Undo2 size={size} />, { type: 'undo' })}
      {button('redo', `重做（${IS_MAC ? '⌘⇧Z' : 'Ctrl+Y'}）`, <Redo2 size={size} />, { type: 'redo' })}
      {onLineNumbersChange && (
        <>
          {divider('d4')}
          <button
            type="button"
            className="md-toolbar-btn md-toolbar-btn-toggle"
            aria-pressed={Boolean(lineNumbers)}
            aria-label={lineNumbers ? '隐藏行号' : '显示行号'}
            title={lineNumbers ? '隐藏行号（只影响编辑器，不写进文章）' : '显示行号（只影响编辑器，不写进文章）'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onLineNumbersChange(!lineNumbers)}
          >
            <Hash size={size} />
          </button>
        </>
      )}
    </div>
  );
}
