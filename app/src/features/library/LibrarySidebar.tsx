/**
 * 左侧文章栏（参考 Mars）：文件夹 + 文章的目录树，常驻在编辑区左边。
 *
 * 右上角「+」：新建草稿、新建文件夹、从链接导入、打开本地文件。行上悬停出现「⋯」，右键也行：
 * 重命名、移到别的文件夹、复制一份、下载 .md、删除。文章和文件夹都可以拖进别的文件夹，
 * 拖到空白处回到最外层。删文件夹时里面的文章上移一层，不会删掉任何文章。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronRight,
  Copy,
  Download,
  FileCheck,
  FileDiff,
  FilePenLine,
  FilePlus2,
  FileUp,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Trash2,
  X, ArrowLeftRight } from 'lucide-react';
import { formatTime, type Article } from './libraryModel';
import { buildTree, canMoveFolder, folderAndDescendants, formatCount, type Folder, type TreeNode } from './folders';
import { shortcutHint } from '../commands/shortcuts';
import { FILTERS, articleStatus, type ArticleStatus, type StatusFilter, type StatusInfo } from './articleStatus';
import { useDragWidth } from '../../hooks/useDragWidth';
import './library-sidebar.css';

interface Props {
  articles: Article[];
  folders: Folder[];
  currentId?: string;
  error?: string;
  expanded: Set<string>;
  onToggleFolder: (id: string, open?: boolean) => void;
  onOpen: (id: string) => void;
  onCreate: (folderId?: string) => void;
  /** 新建文件夹，返回新文件夹（马上进入重命名） */
  onCreateFolder: (parentId?: string) => Folder | Promise<Folder>;
  onImportUrl: (folderId?: string) => void;
  /** 打开本地 .md / .txt 文件（「+」菜单里） */
  onOpenFile?: () => void;
  onRename: (id: string, title: string) => void;
  onRenameFolder: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDownload: (article: Article) => void;
  /** 工作区（文章存在硬盘上的文件夹里）：底部显示文件夹，右键菜单可以在资源管理器里显示 */
  workspace?: { name: string; path: string; onOpenFolder: () => void; onSwitch: () => void; onReveal: (id: string) => void };
  onDelete: (id: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveArticle: (id: string, folderId: string | undefined) => void;
  onMoveFolder: (id: string, parentId: string | undefined) => void;
  onCollapse: () => void;
  /** 还有没审完的 Agent 改动：文章 id → 还剩几处（-1 表示有、还没数） */
  pendingReviews?: Record<string, number>;
  /** 标为定稿 / 取消定稿 */
  onSetFinal?: (id: string, final: boolean) => void;
}

const STATUS_ICON: Record<ArticleStatus, typeof FileText> = {
  review: FileDiff,
  draft: FilePenLine,
  pushed: FileUp,
  changed: FileUp,
  final: FileCheck,
  'final-changed': FileCheck,
};

/** 文件图标的形状和颜色一起表示状态（不只靠颜色）；推送 / 定稿后又改过的右上角多一个橙点 */
function StatusIcon({ info, size = 15 }: { info: Pick<StatusInfo, 'status'>; size?: number }) {
  const Icon = STATUS_ICON[info.status];
  return (
    <span className={`lib-st lib-st-${info.status}`} aria-hidden="true">
      <Icon size={size} className="lib-icon" />
    </span>
  );
}

const FILTER_ICON: Record<StatusFilter, typeof FileText | null> = { all: null, review: FileDiff, draft: FilePenLine, pushed: FileUp, final: FileCheck };

type Target = { kind: 'article'; id: string } | { kind: 'folder'; id: string };
interface MenuState { x: number; y: number; target?: Target }

const DRAG_TYPE = 'application/x-gzh-library-node';

/** 菜单贴着点击位置弹出，但不超出窗口：渲染后量一下尺寸再挪回窗口里 */
function useMenuPosition(menu: MenuState | null, variant: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!menu || !element) return;
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8))}px`;
  }, [menu, variant]);
  return ref;
}

export function LibrarySidebar(props: Props) {
  const { articles, folders, currentId, expanded } = props;
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [renaming, setRenaming] = useState<Target | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [moving, setMoving] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragging = useRef<Target | null>(null);
  const menuRef = useMenuPosition(menu, `${moving}-${confirmDelete}`);

  const [filter, setFilter] = useState<StatusFilter>('all');
  const statuses = useMemo(() => new Map(articles.map((article) => [article.id, articleStatus(article, props.pendingReviews?.[article.id])])), [articles, props.pendingReviews]);
  const groupCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = { all: articles.length, review: 0, draft: 0, pushed: 0, final: 0 };
    for (const info of statuses.values()) counts[info.group] += 1;
    return counts;
  }, [articles.length, statuses]);
  const rows = useMemo(
    () => buildTree(folders, articles, expanded, query, filter === 'all' ? undefined : (article) => statuses.get(article.id)?.group === filter),
    [folders, articles, expanded, query, filter, statuses],
  );
  const resize = useDragWidth({ storageKey: 'luobo_library_width', initial: 252, min: 220, max: 420, edge: 'right' });

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event.type === 'mousedown' && menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu, menuRef]);

  const openMenu = (x: number, y: number, target?: Target) => {
    setConfirmDelete(false);
    setMoving(false);
    setMenu({ x, y, target });
  };
  const fromButton = (event: ReactMouseEvent<HTMLElement>, target?: Target) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    if (menu && menu.target?.id === target?.id && menu.target?.kind === target?.kind) { setMenu(null); return; }
    openMenu(target ? rect.left : rect.right - 200, rect.bottom + 4, target);
  };

  const startRename = (target: Target) => {
    setMenu(null);
    setRenaming(target);
    setRenameDraft(target.kind === 'article'
      ? articles.find((article) => article.id === target.id)?.title ?? ''
      : folders.find((folder) => folder.id === target.id)?.name ?? '');
  };
  const commitRename = () => {
    if (!renaming) return;
    if (renaming.kind === 'article') props.onRename(renaming.id, renameDraft);
    else if (renameDraft.trim()) props.onRenameFolder(renaming.id, renameDraft.trim());
    setRenaming(null);
  };
  const newFolder = async (parentId?: string) => {
    setMenu(null);
    let folder: Folder;
    try { folder = await props.onCreateFolder(parentId); } catch { return; }
    if (parentId) props.onToggleFolder(parentId, true);
    setRenaming({ kind: 'folder', id: folder.id });
    setRenameDraft(folder.name);
  };

  /* ---------- 拖拽 ---------- */
  const onDragStart = (event: DragEvent, target: Target) => {
    dragging.current = target;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(target));
  };
  const canDrop = (folderId: string | undefined) => {
    const source = dragging.current;
    if (!source) return false;
    if (source.kind === 'folder') return source.id !== folderId && canMoveFolder(folders, source.id, folderId);
    return true;
  };
  const dropOn = (event: DragEvent, folderId: string | undefined) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    const source = dragging.current;
    const allowed = canDrop(folderId);
    dragging.current = null;
    if (!source || !allowed) return;
    if (source.kind === 'article') props.onMoveArticle(source.id, folderId);
    else props.onMoveFolder(source.id, folderId);
    if (folderId) props.onToggleFolder(folderId, true);
  };
  const dragOver = (event: DragEvent, folderId: string | undefined, key: string) => {
    if (!dragging.current || !canDrop(folderId)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dropTarget !== key) setDropTarget(key);
  };

  /* ---------- 菜单内容 ---------- */
  const menuItem = (key: string, icon: ReactNode, label: string, run: () => void, options: { hint?: string; danger?: boolean; keepOpen?: boolean } = {}) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      className={`lib-menu-item${options.danger ? ' is-danger' : ''}`}
      onClick={() => { if (!options.keepOpen) setMenu(null); run(); }}
    >
      {icon}<span>{label}</span>{options.hint && <kbd>{options.hint}</kbd>}
    </button>
  );

  const moveTargets = (target: Target) => {
    const blocked = target.kind === 'folder' ? folderAndDescendants(folders, target.id) : new Set<string>();
    const currentParent = target.kind === 'article'
      ? articles.find((article) => article.id === target.id)?.folderId
      : folders.find((folder) => folder.id === target.id)?.parentId;
    const list: Array<{ id: string | undefined; name: string; depth: number }> = [{ id: undefined, name: '最外层', depth: 0 }];
    const walk = (parentId: string | undefined, depth: number) => {
      folders.filter((folder) => folder.parentId === parentId && !blocked.has(folder.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
        .forEach((folder) => { list.push({ id: folder.id, name: folder.name, depth }); walk(folder.id, depth + 1); });
    };
    walk(undefined, 1);
    return list.map((item) => (
      <button
        key={item.id ?? 'root'}
        type="button"
        role="menuitem"
        className="lib-menu-item"
        disabled={item.id === currentParent || (!item.id && !currentParent)}
        style={{ paddingLeft: 10 + item.depth * 14 }}
        onClick={() => {
          setMenu(null);
          if (target.kind === 'article') props.onMoveArticle(target.id, item.id);
          else props.onMoveFolder(target.id, item.id);
        }}
      >
        {item.id ? <FolderIcon size={14} /> : <FolderOpen size={14} />}<span>{item.name}</span>
      </button>
    ));
  };

  const menuContent = () => {
    if (!menu) return null;
    const target = menu.target;
    if (!target) {
      return [
        menuItem('new', <FilePlus2 size={15} />, '新建草稿', () => props.onCreate(), { hint: shortcutHint('newArticle') }),
        menuItem('folder', <FolderPlus size={15} />, '新建文件夹', () => newFolder()),
        menuItem('url', <Globe size={15} />, '从链接导入', () => props.onImportUrl()),
        ...(props.onOpenFile ? [menuItem('open', <FolderOpen size={15} />, '打开本地文件', () => props.onOpenFile?.(), { hint: '.md / .txt' })] : []),
      ];
    }
    if (moving) return [<div key="h" className="lib-menu-title">移到…</div>, ...moveTargets(target)];
    if (target.kind === 'folder') {
      const folder = folders.find((item) => item.id === target.id);
      if (!folder) return null;
      return [
        menuItem('new', <FilePlus2 size={15} />, '在这里新建草稿', () => props.onCreate(folder.id)),
        menuItem('folder', <FolderPlus size={15} />, '新建子文件夹', () => newFolder(folder.id)),
        menuItem('url', <Globe size={15} />, '从链接导入到这里', () => props.onImportUrl(folder.id)),
        <div key="d1" className="lib-menu-divider" />,
        menuItem('rename', <Pencil size={15} />, '重命名', () => startRename(target), { hint: 'F2' }),
        menuItem('move', <FolderInput size={15} />, '移到…', () => setMoving(true), { keepOpen: true }),
        confirmDelete
          ? menuItem('delete', <Trash2 size={15} />, '确认删除？里面的文章会移到上一层', () => props.onDeleteFolder(folder.id), { danger: true })
          : menuItem('delete', <Trash2 size={15} />, '删除文件夹', () => setConfirmDelete(true), { danger: true, keepOpen: true }),
      ];
    }
    const article = articles.find((item) => item.id === target.id);
    if (!article) return null;
    return [
      menuItem('open', <FileText size={15} />, '打开', () => props.onOpen(article.id)),
      menuItem('rename', <Pencil size={15} />, '重命名', () => startRename(target), { hint: 'F2' }),
      menuItem('move', <FolderInput size={15} />, '移到…', () => setMoving(true), { keepOpen: true }),
      menuItem('dup', <Copy size={15} />, '复制一份', () => props.onDuplicate(article.id)),
      ...(props.onSetFinal ? [article.meta.finalizedAt
        ? menuItem('final', <FilePenLine size={15} />, '取消定稿', () => props.onSetFinal?.(article.id, false))
        : menuItem('final', <FileCheck size={15} />, '标为定稿', () => props.onSetFinal?.(article.id, true))] : []),
      props.workspace
        ? menuItem('reveal', <FolderOpen size={15} />, '在资源管理器中显示', () => props.workspace?.onReveal(article.id))
        : menuItem('download', <Download size={15} />, '下载 .md 文件', () => props.onDownload(article)),
      <div key="d1" className="lib-menu-divider" />,
      confirmDelete
        ? menuItem('delete', <Trash2 size={15} />, props.workspace ? '确认删除？文件会放进回收站' : '确认删除？删除后 6 秒内可以撤销', () => props.onDelete(article.id), { danger: true })
        : menuItem('delete', <Trash2 size={15} />, '删除', () => setConfirmDelete(true), { danger: true, keepOpen: true }),
    ];
  };

  const onRowKey = (event: ReactKeyboardEvent, target: Target) => {
    if (event.key === 'F2') { event.preventDefault(); startRename(target); }
    if (event.key === 'Delete') {
      event.preventDefault();
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      openMenu(rect.left + 24, rect.bottom, target);
      setConfirmDelete(true);
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      openMenu(rect.left + 24, rect.bottom, target);
    }
  };

  const renameInput = (placeholder: string) => (
    <input
      autoFocus
      className="lib-rename"
      value={renameDraft}
      placeholder={placeholder}
      aria-label="新名字"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setRenameDraft(event.target.value)}
      onBlur={commitRename}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') commitRename();
        if (event.key === 'Escape') setRenaming(null);
      }}
    />
  );

  const renderRow = (node: TreeNode) => {
    const indent = { paddingLeft: 8 + node.depth * 16 };
    if (node.kind === 'folder') {
      const { folder } = node;
      const target: Target = { kind: 'folder', id: folder.id };
      const isRenaming = renaming?.kind === 'folder' && renaming.id === folder.id;
      const menuOpen = menu?.target?.kind === 'folder' && menu.target.id === folder.id;
      return (
        <li key={`f-${folder.id}`} role="treeitem" aria-expanded={node.expanded} aria-level={node.depth + 1}>
          <div
            className={`lib-row is-folder${dropTarget === folder.id ? ' is-drop' : ''}${menuOpen ? ' is-menu' : ''}`}
            style={indent}
            draggable={!isRenaming}
            onDragStart={(event) => onDragStart(event, target)}
            onDragEnd={() => { dragging.current = null; setDropTarget(null); }}
            onDragOver={(event) => dragOver(event, folder.id, folder.id)}
            onDragLeave={() => setDropTarget((current) => (current === folder.id ? null : current))}
            onDrop={(event) => dropOn(event, folder.id)}
            onContextMenu={(event) => { event.preventDefault(); openMenu(event.clientX, event.clientY, target); }}
          >
            {isRenaming ? (
              <>
                <ChevronRight size={14} className="lib-chevron" />
                <FolderIcon size={15} className="lib-icon" />
                {renameInput('文件夹名字')}
              </>
            ) : (
              <button
                type="button"
                className="lib-main"
                onClick={() => props.onToggleFolder(folder.id)}
                onDoubleClick={() => startRename(target)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight' && !node.expanded) props.onToggleFolder(folder.id, true);
                  if (event.key === 'ArrowLeft' && node.expanded) props.onToggleFolder(folder.id, false);
                  onRowKey(event, target);
                }}
                title={folder.name}
              >
                <ChevronRight size={14} className={`lib-chevron${node.expanded ? ' is-open' : ''}`} />
                {node.expanded ? <FolderOpen size={15} className="lib-icon" /> : <FolderIcon size={15} className="lib-icon" />}
                <span className="lib-name">{folder.name}</span>
                <span className="lib-meta">{node.count || ''}</span>
              </button>
            )}
            {!isRenaming && (
              <button type="button" className="lib-more" aria-label={`「${folder.name}」的更多操作`} title="更多操作" onClick={(event) => fromButton(event, target)}>
                <MoreHorizontal size={15} />
              </button>
            )}
          </div>
        </li>
      );
    }
    const { article } = node;
    const target: Target = { kind: 'article', id: article.id };
    const active = article.id === currentId;
    const isRenaming = renaming?.kind === 'article' && renaming.id === article.id;
    const menuOpen = menu?.target?.kind === 'article' && menu.target.id === article.id;
    const info = statuses.get(article.id) ?? articleStatus(article);
    return (
      <li key={`a-${article.id}`} role="treeitem" aria-selected={active} aria-level={node.depth + 1}>
        <div
          className={`lib-row is-article${active ? ' is-active' : ''}${menuOpen ? ' is-menu' : ''}`}
          style={indent}
          draggable={!isRenaming}
          onDragStart={(event) => onDragStart(event, target)}
          onDragEnd={() => { dragging.current = null; setDropTarget(null); }}
          onDragOver={(event) => dragOver(event, article.folderId && folders.some((folder) => folder.id === article.folderId) ? article.folderId : undefined, article.folderId ?? 'root')}
          onDrop={(event) => dropOn(event, article.folderId && folders.some((folder) => folder.id === article.folderId) ? article.folderId : undefined)}
          onContextMenu={(event) => { event.preventDefault(); openMenu(event.clientX, event.clientY, target); }}
        >
          {isRenaming ? (
            <>
              <span className="lib-chevron-space" />
              <StatusIcon info={info} />
              {renameInput('留空则跟随正文第一行')}
            </>
          ) : (
            <button
              type="button"
              className="lib-main"
              aria-current={active ? 'true' : undefined}
              onClick={() => props.onOpen(article.id)}
              onDoubleClick={() => startRename(target)}
              onKeyDown={(event) => onRowKey(event, target)}
              title={`${article.title}\n${info.label} · ${info.detail}\n${formatCount(article.markdown)} · ${formatTime(article.updatedAt)} 编辑 · 双击重命名`}
            >
              <span className="lib-chevron-space" />
              <StatusIcon info={info} />
              <span className="lib-name">{article.title}</span>
              <span className="sr-only">（{info.label}）</span>
              {info.status === 'review'
                ? <span className="lib-review" aria-hidden="true">{info.pending && info.pending > 0 ? info.pending : '待审'}</span>
                : <span className="lib-meta">{formatCount(article.markdown)}</span>}
            </button>
          )}
          {!isRenaming && (
            <button type="button" className="lib-more" aria-label={`「${article.title}」的更多操作`} title="更多操作" onClick={(event) => fromButton(event, target)}>
              <MoreHorizontal size={15} />
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <aside className={`lib-sidebar${resize.dragging ? ' is-resizing' : ''}`} aria-label="我的文章" style={{ '--lib-width': `${resize.width}px` } as CSSProperties}>
      <div className="lib-resize" aria-label="调整文章栏宽度" title="拖动调整宽度，双击恢复默认" {...resize.handleProps} />
      <header className="lib-head">
        {searching ? (
          <label className="lib-search">
            <Search size={14} />
            <input
              autoFocus
              value={query}
              placeholder="搜索标题或正文"
              aria-label="搜索文章"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setQuery(''); setSearching(false); } }}
            />
            <button type="button" aria-label="关闭搜索" onClick={() => { setQuery(''); setSearching(false); }}><X size={13} /></button>
          </label>
        ) : (
          <>
            <div className="lib-title">
              <strong>我的文章</strong>
              <span>{articles.length} 篇</span>
            </div>
            <button type="button" className="lib-head-btn" aria-label="搜索文章" title="搜索标题或正文" onClick={() => setSearching(true)}><Search size={15} /></button>
            <button type="button" className="lib-head-btn" aria-label="收起文章栏" title={`收起文章栏（${shortcutHint('library')}）`} onClick={props.onCollapse}><PanelLeftClose size={15} /></button>
          </>
        )}
        <button
          type="button"
          className={`lib-add${menu && !menu.target ? ' is-open' : ''}`}
          aria-label="新建"
          aria-haspopup="menu"
          aria-expanded={Boolean(menu && !menu.target)}
          title="新建草稿、新建文件夹、从链接导入、打开本地文件"
          onClick={(event) => fromButton(event)}
        >
          <Plus size={16} />
        </button>
      </header>

      {articles.length > 1 && (
        <div className="lib-filters" role="radiogroup" aria-label="按状态筛选">
          {FILTERS.map(({ id, label }) => {
            const Icon = FILTER_ICON[id];
            const count = groupCounts[id];
            const on = filter === id;
            // 没有文章的状态不显示：一排灰色的「0」只是噪音
            if (!on && id !== 'all' && count === 0) return null;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={`${label} ${count} 篇`}
                className={`lib-filter is-${id}${on ? ' is-on' : ''}`}
                title={`${label} · ${count} 篇`}
                onClick={() => setFilter(on && id !== 'all' ? 'all' : id)}
              >
                {Icon && <span className={`lib-st lib-st-${id === 'pushed' ? 'pushed' : id}`} aria-hidden="true"><Icon size={12} /></span>}
                <span className="lib-filter-label">{label}</span>
                <span className="lib-filter-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {props.error && <p className="lib-error">文章库打不开：{props.error}。当前文章仍会自动保存，但不能切换。</p>}

      <ul
        className={`lib-tree${dropTarget === 'root' ? ' is-drop' : ''}`}
        role="tree"
        aria-label="文章和文件夹"
        onDragOver={(event) => dragOver(event, undefined, 'root')}
        onDragLeave={(event) => { if (event.currentTarget === event.target) setDropTarget(null); }}
        onDrop={(event) => dropOn(event, undefined)}
        onContextMenu={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); openMenu(event.clientX, event.clientY); } }}
      >
        {rows.map(renderRow)}
        {!rows.length && (
          <li className="lib-empty">
            {query ? '没有找到匹配的文章' : filter !== 'all' ? <>没有「{FILTERS.find((item) => item.id === filter)?.label}」的文章 · <button type="button" className="lib-empty-link" onClick={() => setFilter('all')}>看全部</button></> : <>还没有文章，点右上角「+」新建<br /><small>都保存在这台电脑上，可以拖进文件夹整理</small></>}
          </li>
        )}
      </ul>

      {props.workspace ? (
        <footer className="lib-foot lib-foot-workspace">
          <button type="button" className="lib-foot-folder" title={`打开工作区文件夹：${props.workspace.path}`} onClick={props.workspace.onOpenFolder}>
            <FolderOpen size={13} /><span>{props.workspace.name}</span>
          </button>
          <button type="button" className="lib-foot-switch" title="换一个工作区文件夹" aria-label="换一个工作区文件夹" onClick={props.workspace.onSwitch}><ArrowLeftRight size={12} /><span>切换</span></button>
        </footer>
      ) : null}

      {menu && createPortal(
        <div
          ref={menuRef}
          className="lib-menu"
          role="menu"
          data-ui-surface
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {menuContent()}
        </div>,
        document.body,
      )}
    </aside>
  );
}
