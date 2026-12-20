import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, CircleHelp, History, Maximize2, Minimize2, PanelLeftClose, PenTool, PanelLeftOpen, Search, Settings } from 'lucide-react';
import './workbench.css';
import { shortcutHint } from '../../features/commands/shortcuts';
import { HeaderMenu } from '../ui/HeaderMenu';

interface WorkbenchShellProps {
  children: ReactNode;
  actions: ReactNode;
  /** 顶栏左侧的文章标题（可点击打开文章列表） */
  title?: ReactNode;
  onHistory?: () => void;
  draftState: 'saving' | 'saved' | 'error';
  onSettings: () => void;
  onHelp: () => void;
  /** 打开命令面板 */
  onCommand?: () => void;
  /** 左侧文章栏的开关 */
  sidebar?: { open: boolean; onToggle: () => void };
  /** 进入 / 退出专注全屏时通知外层（进入时把文章栏收起来，不挡写作区） */
  onFocusChange?: (focus: boolean) => void;
}

export function WorkbenchShell({ children, actions, title, onHistory, draftState, onSettings, onHelp, onCommand, sidebar, onFocusChange }: WorkbenchShellProps) {
  const [focusMode, setFocusMode] = useState(false);
  const [focusBusy, setFocusBusy] = useState(false);
  const onFocusChangeRef = useRef(onFocusChange);
  useEffect(() => { onFocusChangeRef.current = onFocusChange; });
  useEffect(() => { onFocusChangeRef.current?.(focusMode); }, [focusMode]);
  const focusRequestedRef = useRef(false);
  const ownsFullscreenRef = useRef(false);
  const leaveFocus = useCallback(async () => {
    focusRequestedRef.current = false;
    if (ownsFullscreenRef.current && document.fullscreenElement === document.documentElement) {
      try { await document.exitFullscreen(); }
      catch { if (document.fullscreenElement === document.documentElement) { focusRequestedRef.current = true; return; } }
    }
    setFocusMode(false);
  }, []);
  const enterFocus = async () => {
    focusRequestedRef.current = true;
    setFocusMode(true);
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      setFocusBusy(true);
      ownsFullscreenRef.current = true;
      try {
        // Keep sibling export, AI and notification layers inside the native fullscreen root.
        await document.documentElement.requestFullscreen();
        if (!focusRequestedRef.current && document.fullscreenElement === document.documentElement) await document.exitFullscreen();
      } catch {
        ownsFullscreenRef.current = false;
        // The page-level focus layout also works when native fullscreen is unavailable.
      } finally { setFocusBusy(false); }
    }
  };
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (ownsFullscreenRef.current && document.fullscreenElement !== document.documentElement) {
        ownsFullscreenRef.current = false;
        focusRequestedRef.current = false;
        setFocusMode(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !focusRequestedRef.current) return;
      if (document.querySelector('dialog[open], .wb-control-popover, .wb-actions [aria-expanded="true"]')) return;
      void leaveFocus();
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('keydown', handleEscape);
      focusRequestedRef.current = false;
      if (ownsFullscreenRef.current && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [leaveFocus]);
  const draftLabel = draftState === 'saving' ? '保存中…' : draftState === 'saved' ? '已保存' : '保存失败';
  const draftTitle = draftState === 'error' ? '草稿没能保存到本机，请先导出文章' : '草稿自动保存在本机';
  return (
    <div className={`workbench-shell${focusMode ? ' is-focus-mode' : ''}`}>
      <header className="wb-appbar">
        <div className="wb-brand">
          {sidebar ? (
            <button
              type="button"
              className="wb-sidebar-toggle"
              onClick={sidebar.onToggle}
              aria-pressed={sidebar.open}
              aria-label={sidebar.open ? '收起文章栏' : '打开文章栏'}
              title={`${sidebar.open ? '收起' : '打开'}文章栏（${shortcutHint('library')}）`}
            >
              {sidebar.open ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
            </button>
          ) : <span className="wb-brand-mark"><PenTool size={15} /></span>}
          {title ?? <strong>公众号排版</strong>}
          <span className={`wb-draft-state is-${draftState}`} role="status" title={draftTitle}><span className="wb-status-dot" />{draftLabel}</span>
        </div>
        <div className="wb-actions">
          {actions}
          <span className="wb-appbar-divider" aria-hidden="true" />
          {onHistory && <button className="wb-icon-button" onClick={onHistory} aria-label="历史版本" title={`历史版本（${shortcutHint('history')}）`}><History size={16} /></button>}
          <button className="wb-icon-button" onClick={() => void (focusMode ? leaveFocus() : enterFocus())} disabled={focusBusy} aria-label={focusMode ? '退出专注全屏' : '进入专注全屏'} aria-pressed={focusMode} title={focusMode ? '退出专注全屏（Esc）' : '专注全屏'}>{focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
          {/* 「搜索全部功能」和「语法与帮助」合成一个问号菜单，顶栏右侧只留三个图标 */}
          <HeaderMenu
            label=""
            icon={<CircleHelp size={16} />}
            ariaLabel="帮助与搜索功能"
            buttonClassName="wb-icon-button wb-help-button"
            menuClassName="w-56"
            items={[
              ...(onCommand ? [{ key: 'palette', label: '搜索全部功能', shortcut: shortcutHint('palette'), icon: <Search />, onSelect: onCommand }] : []),
              { key: 'cheatsheet', label: '语法与帮助', shortcut: shortcutHint('cheatsheet'), icon: <BookOpen />, onSelect: onHelp },
            ]}
          />
          <button className="wb-icon-button" onClick={onSettings} aria-label="工作台设置" title={`工作台设置（${shortcutHint('settings')}）`}><Settings size={16} /></button>
        </div>
      </header>
      {children}
    </div>
  );
}
