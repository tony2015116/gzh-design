import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, MoreHorizontal, Plus, X } from 'lucide-react';
import { LAYOUT_STYLES } from '../../core/style';
import type { CurrentStyleSelection } from '../../core/styleScheme';
import {
  MAX_CUSTOM_LAYOUTS, MAX_LAYOUT_NAME, canHideLayout, cleanLayoutName, layoutFromSelection, loadCustomLayouts, loadHiddenLayouts,
  matchCustomLayout, saveCustomLayouts, saveHiddenLayouts, type CustomLayout,
} from '../../core/customLayouts';
import './layout-picker.css';

interface Props {
  selection: CurrentStyleSelection;
  onBuiltin: (layoutId: string) => void;
  onCustom: (layout: CustomLayout) => void;
}

type Dialog =
  | { kind: 'save' }
  | { kind: 'rename' | 'update' | 'delete'; layout: CustomLayout };

const Bullets = ({ items }: { items: React.ReactNode[] }) => (
  <ul className="lp-points">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
);

/** 预览工具栏里的「版式」：内置版式（可隐藏）+ 我的版式（可改名、更新、删除）+ 存成我的版式 */
export function LayoutPicker({ selection, onBuiltin, onCustom }: Props) {
  const [open, setOpen] = useState(false);
  const [layouts, setLayouts] = useState<CustomLayout[]>(loadCustomLayouts);
  const [hidden, setHidden] = useState<string[]>(loadHiddenLayouts);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [name, setName] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) { setOpen(false); setMenuFor(null); } };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); setMenuFor(null); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  useEffect(() => { if (dialog) dialogRef.current?.showModal(); }, [dialog]);

  const matched = matchCustomLayout(selection, layouts);
  const baseName = LAYOUT_STYLES[selection.layoutId]?.name ?? '版式';
  const label = matched?.name ?? baseName;
  const builtins = Object.values(LAYOUT_STYLES);
  const hiddenNames = builtins.filter((style) => hidden.includes(style.id)).map((style) => style.name);

  const commitLayouts = (next: CustomLayout[]) => { setLayouts(next); saveCustomLayouts(next); };
  const commitHidden = (next: string[]) => { setHidden(next); saveHiddenLayouts(next); };
  const uniqueName = (wanted: string, except?: string) => {
    const base = cleanLayoutName(wanted) || '我的版式';
    let candidate = base;
    for (let i = 2; layouts.some((layout) => layout.id !== except && layout.name === candidate); i++) candidate = `${base.slice(0, MAX_LAYOUT_NAME - 3)} ${i}`;
    return candidate;
  };
  const openDialog = (next: Dialog) => {
    setOpen(false);
    setMenuFor(null);
    setName(next.kind === 'save' ? uniqueName(`我的${baseName}`) : next.kind === 'rename' ? next.layout.name : '');
    setDialog(next);
  };
  const closeDialog = () => { dialogRef.current?.close(); setDialog(null); };

  const confirm = () => {
    if (!dialog) return;
    if (dialog.kind === 'save') {
      const layout = layoutFromSelection(selection, uniqueName(name));
      commitLayouts([layout, ...layouts]);
    } else if (dialog.kind === 'rename') {
      commitLayouts(layouts.map((item) => (item.id === dialog.layout.id ? { ...item, name: uniqueName(name, item.id) } : item)));
    } else if (dialog.kind === 'update') {
      const fresh = layoutFromSelection(selection, dialog.layout.name, dialog.layout.id);
      commitLayouts(layouts.map((item) => (item.id === dialog.layout.id ? fresh : item)));
    } else {
      commitLayouts(layouts.filter((item) => item.id !== dialog.layout.id));
    }
    closeDialog();
  };

  const full = layouts.length >= MAX_CUSTOM_LAYOUTS;

  return (
    <div ref={rootRef} className="lp-root">
      <button type="button" className="lp-trigger" aria-haspopup="menu" aria-expanded={open} aria-label="文章版式" title={`文章版式：${label}`} onClick={() => { setOpen((value) => !value); setMenuFor(null); }}>
        <span className="lp-trigger-label">{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div className="lp-pop" role="menu" aria-label="文章版式">
          {layouts.length > 0 && (
            <>
              <p className="lp-group">我的版式</p>
              {layouts.map((layout) => {
                const active = matched?.id === layout.id;
                return (
                  <div key={layout.id}>
                    <div className={`lp-row${active ? ' is-active' : ''}`}>
                      <button type="button" role="menuitemradio" aria-checked={active} className="lp-pick" onClick={() => { onCustom(layout); setOpen(false); }}>
                        <span className="lp-name">{layout.name}</span>
                        <span className="lp-base">基于 {LAYOUT_STYLES[layout.baseLayoutId]?.name}</span>
                      </button>
                      <button type="button" className={`lp-icon${menuFor === layout.id ? ' is-open' : ''}`} aria-label={`「${layout.name}」的更多操作`} aria-haspopup="menu" aria-expanded={menuFor === layout.id} onClick={() => setMenuFor(menuFor === layout.id ? null : layout.id)}>
                        <MoreHorizontal size={15} />
                      </button>
                    </div>
                    {menuFor === layout.id && (
                      <div className="lp-menu" role="menu" aria-label={`「${layout.name}」的操作`}>
                        <button type="button" role="menuitem" onClick={() => { onCustom(layout); setOpen(false); setMenuFor(null); }}>用这个版式</button>
                        <button type="button" role="menuitem" onClick={() => openDialog({ kind: 'rename', layout })}>改名</button>
                        <button type="button" role="menuitem" onClick={() => openDialog({ kind: 'update', layout })}>用现在的样子更新</button>
                        <button type="button" role="menuitem" className="is-danger" onClick={() => openDialog({ kind: 'delete', layout })}>删除</button>
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="lp-sep" />
            </>
          )}

          <p className="lp-group">内置版式</p>
          {builtins.filter((style) => !hidden.includes(style.id)).map((style) => {
            const active = !matched && selection.layoutId === style.id;
            return (
              <div key={style.id} className={`lp-row${active ? ' is-active' : ''}`}>
                <button type="button" role="menuitemradio" aria-checked={active} className="lp-pick" onClick={() => { onBuiltin(style.id); setOpen(false); }}>
                  <span className="lp-name">{style.name}</span>
                  {active && <Check size={14} className="lp-check" aria-hidden="true" />}
                </button>
                {canHideLayout(style.id, hidden) && (
                  <button type="button" className="lp-icon lp-hide" title="隐藏这个版式（可以恢复）" aria-label={`隐藏「${style.name}」`} onClick={() => commitHidden([...hidden, style.id])}>
                    <X size={13} />
                  </button>
                )}
              </div>
            );
          })}
          {hiddenNames.length > 0 && (
            <p className="lp-hint">
              已隐藏 {hiddenNames.length} 个：{hiddenNames.join('、')} · <button type="button" className="lp-link" onClick={() => commitHidden([])}>恢复</button>
            </p>
          )}

          <div className="lp-sep" />
          <button type="button" className="lp-save" disabled={full} onClick={() => openDialog({ kind: 'save' })}>
            <Plus size={15} aria-hidden="true" />把现在的样子存成我的版式…
          </button>
          {full && <p className="lp-hint">最多存 {MAX_CUSTOM_LAYOUTS} 个，先删掉不用的</p>}
        </div>
      )}

      {dialog && (
        <dialog ref={dialogRef} className="lp-dialog" aria-label="我的版式" onCancel={(event) => { event.preventDefault(); closeDialog(); }}>
          <form method="dialog" onSubmit={(event) => { event.preventDefault(); confirm(); }}>
            {dialog.kind === 'save' && (
              <>
                <h2>存成我的版式</h2>
                <label htmlFor="lp-name">名字</label>
                <input id="lp-name" autoFocus value={name} maxLength={MAX_LAYOUT_NAME} onChange={(event) => setName(event.target.value)} />
                <p className="lp-sub">会存下这些：</p>
                <Bullets items={[
                  <><b>底子</b>：{baseName}</>,
                  <><b>排版</b>：字体、字号、行距、段距、左右留白</>,
                  <><b>组件</b>：引用、卡片、代码块、圆角、边框、阴影</>,
                  <><b>图片、强调样式</b>，以及「自己调」里的字距、对齐、首行缩进、表格字号</>,
                ]} />
                <p className="lp-sub">不存这些：</p>
                <Bullets items={[<><b>颜色</b>：跟着主题色走，换颜色点照样能配</>]} />
              </>
            )}
            {dialog.kind === 'rename' && (
              <>
                <h2>给「{dialog.layout.name}」改名</h2>
                <label htmlFor="lp-name">新名字</label>
                <input id="lp-name" autoFocus value={name} maxLength={MAX_LAYOUT_NAME} onChange={(event) => setName(event.target.value)} />
              </>
            )}
            {dialog.kind === 'update' && (
              <>
                <h2>用现在的样子更新「{dialog.layout.name}」？</h2>
                <Bullets items={[
                  <>版式里存的排版、组件、图片样式换成现在的（底子：{baseName}）</>,
                  <>用过它的文章不受影响：每篇存的是完整排版</>,
                ]} />
              </>
            )}
            {dialog.kind === 'delete' && (
              <>
                <h2>删除「{dialog.layout.name}」？</h2>
                <Bullets items={['用过它的文章不受影响：每篇存的是完整排版', '删除后不能恢复；想再用，可以重新存一份']} />
              </>
            )}
            <footer>
              <button type="button" onClick={closeDialog}>取消</button>
              <button type="submit" className={dialog.kind === 'delete' ? 'is-danger' : 'is-primary'} disabled={(dialog.kind === 'save' || dialog.kind === 'rename') && !cleanLayoutName(name)}>
                {dialog.kind === 'save' ? '保存' : dialog.kind === 'rename' ? '改名' : dialog.kind === 'update' ? '更新' : '删除'}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </div>
  );
}
