/**
 * 编辑区上方的格式工具栏（参考 Mars 编辑器）：标题、加粗、斜体、行内代码 | 引用与列表▾ |
 * 代码块 / 表格 / 分割线▾、链接、排版组件▾ | 撤销、重做。不常用的收进下拉，常驻按钮控制在一行放得下。
 *
 * 萝卜不支持待办清单语法，那个位置换成了有序列表；多了一个「组件」菜单，
 * 一点就能插入信息卡片、总结卡片、封面这些萝卜特有的排版组件。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bold,
  ChevronDown,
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
import { useToolbarFit } from '../../features/layout/useToolbarFit';

/** 放不下时逐级收起：先去掉「组件」两个字，再收窄分隔线（实际量，见 useToolbarFit） */
const TOOLBAR_LEVELS = ['is-compact', 'is-tight'];

const mod = IS_MAC ? '⌘' : 'Ctrl+';

const COMPONENT_GROUPS = ['高级排版组件', '整篇结构组件', '图片与图组'];

function Menu({ label, icon, text, children }: { label: string; icon: ReactNode; text?: string; children: (close: () => void) => ReactNode }) {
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
      <button type="button" className={`md-toolbar-btn md-toolbar-btn-menu${text ? ' has-text' : ''}`} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen((value) => !value)}>
        {icon}
        {text && <span className="md-toolbar-btn-text">{text}</span>}
        <ChevronDown size={10} className="md-toolbar-chevron" aria-hidden />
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
  /** 靠右放的额外按钮（文章图片） */
  trailing?: ReactNode;
}

export function EditorToolbar({ onFormat, lineNumbers, onLineNumbersChange, trailing }: EditorToolbarProps) {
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
  /** 下拉菜单里的一项：图标 + 名称，右边灰字是快捷键 */
  const item = (close: () => void, key: string, label: string, icon: ReactNode, action: FormatAction) => (
    <button key={key} type="button" role="menuitem" className="md-toolbar-menu-item"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { close(); onFormat(action); }}>
      {icon}{label}
    </button>
  );
  const size = 15;
  const fitRef = useToolbarFit<HTMLDivElement>(TOOLBAR_LEVELS);

  return (
    <div ref={fitRef} className="md-toolbar" role="toolbar" aria-label="Markdown 格式">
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
      <Menu label="引用与列表" icon={<Quote size={size} />}>
        {(close) => [
          item(close, 'quote', '引用', <Quote size={14} />, { type: 'prefix', kind: 'quote' }),
          item(close, 'bullet', '无序列表', <List size={14} />, { type: 'prefix', kind: 'bullet' }),
          item(close, 'ordered', '有序列表', <ListOrdered size={14} />, { type: 'prefix', kind: 'ordered' }),
        ]}
      </Menu>
      {divider('d2')}
      <Menu label="插入代码块、表格、分割线" icon={<SquareCode size={size} />}>
        {(close) => [
          item(close, 'fence', '代码块', <SquareCode size={14} />, { type: 'block', text: CODE_TEMPLATE, cursorOffset: 4 }),
          item(close, 'table', '表格', <Table size={14} />, { type: 'block', text: TABLE_TEMPLATE, cursorOffset: TABLE_TEMPLATE.indexOf('|  |') + 2 }),
          item(close, 'hr', '分割线', <Minus size={14} />, { type: 'block', text: '---' }),
        ]}
      </Menu>
      {button('link', '链接', <Link size={size} />, { type: 'link' })}
      <Menu label="插入排版组件" text="组件" icon={<LayoutTemplate size={size} />}>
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
      {trailing && <><span className="md-toolbar-spacer" aria-hidden />{trailing}</>}
    </div>
  );
}
