import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { THEMES, createCustomTheme, isCustomThemeId, normalizeHex, type Theme } from '../../core/theme';
import { MAX_CUSTOM_SWATCHES, addCustomSwatch, loadSwatches, removeSwatch, restoreDefaults, saveSwatches } from './themeSwatches';

/** 「＋」弹出的取色：系统取色器 + 色号输入，可以顺手加到常用色 */
function AddColor({ initial, full, hiddenCount, onPick, onRestore, onManage, onClose }: {
  initial: string;
  full: boolean;
  hiddenCount: number;
  onPick: (hex: string, keep: boolean) => void;
  onRestore: () => void;
  /** 进入「整理」：色点上出现 ×，可以删掉不用的颜色 */
  onManage: () => void;
  onClose: () => void;
}) {
  const [hex, setHex] = useState(initial.toUpperCase());
  const [text, setText] = useState(initial.toUpperCase());
  const [keep, setKeep] = useState(!full);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node) && !(event.target as Element).closest?.('.wb-theme-add')) onClose(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [onClose]);
  const valid = Boolean(normalizeHex(text));
  return (
    <div className="wb-theme-pop" ref={ref} role="dialog" aria-label="添加主题色">
      <strong>添加主题色</strong>
      <div className="wb-theme-pop-row">
        <label className="wb-theme-pop-swatch" style={{ background: hex }} title="打开取色器">
          <input type="color" value={hex.toLowerCase()} aria-label="取色器" onChange={(event) => { const next = event.target.value.toUpperCase(); setHex(next); setText(next); }} />
        </label>
        <input
          className="wb-theme-pop-hex"
          value={text}
          maxLength={7}
          spellCheck={false}
          aria-label="色号"
          aria-invalid={!valid}
          onChange={(event) => {
            setText(event.target.value);
            const next = normalizeHex(event.target.value);
            if (next) setHex(next.toUpperCase());
          }}
          onKeyDown={(event) => { if (event.key === 'Enter' && valid) onPick(hex, keep && !full); }}
        />
      </div>
      <label className="wb-theme-pop-keep">
        <input type="checkbox" checked={keep && !full} disabled={full} onChange={(event) => setKeep(event.target.checked)} />
        {full ? `常用色满了（最多 ${MAX_CUSTOM_SWATCHES} 个），先删掉一个` : '加到常用色'}
      </label>
      <div className="wb-theme-pop-actions">
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" className="is-primary" disabled={!valid} onClick={() => onPick(hex, keep && !full)}>用这个颜色</button>
      </div>
      <button type="button" className="wb-theme-pop-restore" onClick={onManage}>整理这一排颜色…</button>
      {hiddenCount > 0 && (
        <button type="button" className="wb-theme-pop-restore" onClick={onRestore}>恢复默认颜色（找回删掉的 {hiddenCount} 个）</button>
      )}
    </div>
  );
}

/**
 * 预览栏的主题色：预设色 + 自己加的常用色 + 「＋」。
 * 删颜色要先在「＋」里点「整理这一排颜色」，这时色点右上角才出现 ×（预设色是隐藏，可以恢复）；
 * 平时色点只负责选择，悬停不会冒出删除按钮，免得误删。
 * 正在用的自定义色还没加进常用色时，也临时显示在最后，方便看出现在用的是哪个。
 */
export function ThemeDots({ active, onSelect }: { active: Theme; onSelect: (theme: Theme) => void }) {
  const [swatches, setSwatches] = useState(loadSwatches);
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const update = (next: Parameters<typeof saveSwatches>[0]) => setSwatches(saveSwatches(next));
  const presets = Object.values(THEMES).filter((theme) => !swatches.hidden.includes(theme.id));
  const customs = swatches.custom.map((hex) => createCustomTheme(hex));
  const activeIsCustom = isCustomThemeId(active.id);
  const unsaved = activeIsCustom && !customs.some((theme) => theme.id === active.id) ? active : null;

  const dot = (theme: Theme, remove?: () => void, extra = '') => (
    <span key={theme.id} className={`wb-theme-slot${extra}`}>
      <button
        type="button"
        onClick={() => onSelect(theme)}
        className="wb-theme-dot"
        style={{ background: theme.primary }}
        title={isCustomThemeId(theme.id) ? `自定义 ${theme.primary.toUpperCase()}` : theme.name}
        aria-label={isCustomThemeId(theme.id) ? `自定义主题色 ${theme.primary}` : theme.name}
        aria-pressed={active.id === theme.id}
      />
      {remove && managing && (
        <button type="button" className="wb-theme-x" onClick={remove} aria-label={`删掉 ${isCustomThemeId(theme.id) ? theme.primary : theme.name}`} title="从这一排删掉">
          <X size={8} strokeWidth={3} />
        </button>
      )}
    </span>
  );

  return (
    <div className={`wb-theme-dots${managing ? ' is-managing' : ''}`} role="group" aria-label="主题色">
      {presets.map((theme) => dot(theme, () => update(removeSwatch(swatches, { presetId: theme.id }))))}
      {customs.map((theme) => dot(theme, () => update(removeSwatch(swatches, { hex: theme.primary }))))}
      {unsaved && dot(unsaved, undefined, ' is-unsaved')}
      {managing ? (
        <button type="button" className="wb-theme-done" onClick={() => setManaging(false)}>完成</button>
      ) : (
      <span className="wb-theme-slot">
        <button type="button" className="wb-theme-add" onClick={() => setAdding(!adding)} aria-expanded={adding} aria-label="添加主题色" title="添加主题色">
          <Plus size={11} strokeWidth={2.5} />
        </button>
        {adding && (
          <AddColor
            initial={active.primary}
            full={swatches.custom.length >= MAX_CUSTOM_SWATCHES}
            hiddenCount={swatches.hidden.length}
            onClose={() => setAdding(false)}
            onRestore={() => update(restoreDefaults(swatches))}
            onManage={() => { setAdding(false); setManaging(true); }}
            onPick={(hex, keep) => {
              if (keep) { const next = addCustomSwatch(swatches, hex); if (next) update(next); }
              onSelect(createCustomTheme(hex));
              setAdding(false);
            }}
          />
        )}
      </span>
      )}
    </div>
  );
}
