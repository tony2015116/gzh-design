/**
 * 「自己调」（参考 Mars 的主题工坊）：固定在窗口最右侧，按元素分组列出全部样式设置。
 *
 * - 改动立刻画在中间的预览里，预览就是它的输出；
 * - 每一项和打开时（或上次保存时）比，改过的有标记，可以单项还原，分组标题上显示改了几项；
 * - 顶上可以搜设置项；点预览里的任意元素，会直接展开并跳到它所在的分组。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Palette, Pipette, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Segmented } from '../../components/ui/Segmented';
import { THEMES, createCustomTheme, getTheme, isCustomThemeId, normalizeHex } from '../../core/theme';
import { LAYOUT_STYLES } from '../../core/style';
import type { StudioSectionId } from '../../core/elementStyle';
import type { StyleScheme } from '../../core/styleScheme';
import { STUDIO_FIELDS, STUDIO_SECTIONS, changedFields, matchField, type StudioField, type StudioValue } from './studioFields';
import './theme-studio.css';
import { confirmDialog } from '../../components/ui/confirm';

export interface ThemeStudioProps {
  value: StudioValue;
  /** 打开时（或上次保存后）的样子：判断改了什么、单项还原、全部还原都以它为准 */
  origin: StudioValue;
  onChange: (next: StudioValue) => void;
  /** 预览里点了某个元素；每次都是新对象，同一个元素点两次也会再跳一次 */
  pick: { section: StudioSectionId; at: number } | null;
  /** 起点：可以换成任意一套方案重新开始 */
  schemes: { featured: StyleScheme[]; mine: StyleScheme[] };
  startId?: string;
  onStart: (scheme: StyleScheme) => void;
  /** 正在编辑的「我的方案」 */
  editing?: { name: string };
  onSaveEditing: () => void;
  onSaveAs: (name: string) => void;
  onSniff: () => void;
  onClose: () => void;
}

const SECTION_MS = 180;

/* ---------------- 单个控件 ---------------- */

function ColorInput({ value, onChange, optional, placeholder }: { value: string | undefined; onChange: (value: string | undefined) => void; optional?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState<{ for: string | undefined; text: string }>({ for: value, text: value ?? '' });
  const text = draft.for === value ? draft.text : value ?? '';
  const commit = () => {
    const hex = normalizeHex(text);
    if (hex) onChange(hex);
    else if (!text.trim() && optional) onChange(undefined);
    else setDraft({ for: value, text: value ?? '' });
  };
  return (
    <div className="ts-color">
      <label className={`ts-color-swatch${value ? '' : ' is-empty'}`} style={value ? { background: value } : undefined} title="选颜色">
        <input type="color" value={(value ?? '#ffffff').toLowerCase()} onChange={(event) => onChange(event.target.value.toUpperCase())} />
      </label>
      <input
        className="ts-input ts-mono"
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        maxLength={7}
        onChange={(event) => setDraft({ for: value, text: event.target.value })}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); }}
      />
    </div>
  );
}

function RangeInput({ value, control, onChange }: { value: number | undefined; control: Extract<StudioField['control'], { kind: 'range' }>; onChange: (value: number | undefined) => void }) {
  const decimals = String(control.step).split('.')[1]?.length ?? 0;
  return (
    <div className={`ts-range${value === undefined ? ' is-unset' : ''}`}>
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step}
        value={value ?? control.min}
        onChange={(event) => onChange(Number(Number(event.target.value).toFixed(decimals)))}
      />
      <output>{value === undefined ? control.placeholder ?? '—' : `${value.toFixed(decimals)}${control.unit}`}</output>
    </div>
  );
}

function ThemePicker({ themeId, onChange }: { themeId: string; onChange: (id: string) => void }) {
  const theme = getTheme(themeId) ?? THEMES.emerald;
  const custom = isCustomThemeId(themeId);
  const pick = (hex: string) => {
    const color = normalizeHex(hex);
    if (!color) return;
    const preset = Object.values(THEMES).find((item) => item.primary.toUpperCase() === color);
    onChange((preset ?? createCustomTheme(color)).id);
  };
  return (
    <div className="ts-theme">
      <div className="ts-swatches" role="radiogroup" aria-label="主题色">
        {Object.values(THEMES).map((item) => (
          <button key={item.id} type="button" role="radio" aria-checked={themeId === item.id} className="ts-swatch" style={{ background: item.primary }} title={item.name} aria-label={item.name} onClick={() => onChange(item.id)}>
            {themeId === item.id && <Check size={12} />}
          </button>
        ))}
        <label className={`ts-swatch is-picker${custom ? ' is-active' : ''}`} title="任选一个颜色" style={custom ? { background: theme.primary } : undefined}>
          {custom ? <Check size={12} /> : <Palette size={12} />}
          <input type="color" aria-label="自定义主题色" value={theme.primary.toLowerCase()} onChange={(event) => pick(event.target.value)} />
        </label>
      </div>
      <ColorInput value={theme.primary} onChange={(hex) => { if (hex) pick(hex); }} />
    </div>
  );
}

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="ts-switch" onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

/** 分组展开收起：高度从 0 滚到内容高度，收起后不渲染里面的控件 */
function SectionBody({ open, render }: { open: boolean; render: () => ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const [tall, setTall] = useState(open);
  const last = useRef<ReactNode>(null);
  // eslint-disable-next-line react-hooks/refs -- 收起动画期间要继续显示上一次的内容
  if (open) last.current = render();
  useEffect(() => {
    if (open) {
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        setMounted(true);
        inner = requestAnimationFrame(() => setTall(true));
      });
      return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
    }
    const shrink = requestAnimationFrame(() => setTall(false));
    const timer = window.setTimeout(() => setMounted(false), SECTION_MS);
    return () => { cancelAnimationFrame(shrink); window.clearTimeout(timer); };
  }, [open]);
  if (!mounted && !open) return null;
  return (
    <div className={`ts-slide${tall ? ' is-open' : ''}`}>
      {/* eslint-disable-next-line react-hooks/refs */}
      <div className="ts-slide-clip">{last.current}</div>
    </div>
  );
}

/* ---------------- 面板 ---------------- */

export function ThemeStudio(props: ThemeStudioProps) {
  const { value, origin, onChange, pick } = props;
  const [open, setOpen] = useState<Set<StudioSectionId>>(() => new Set(['global']));
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [jump, setJump] = useState<{ id: StudioSectionId; at: number } | null>(null);
  const [lastPick, setLastPick] = useState(pick);
  const sectionRefs = useRef<Partial<Record<StudioSectionId, HTMLElement | null>>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const changed = useMemo(() => changedFields(value, origin), [value, origin]);
  const dirty = changed.fields.size > 0;

  // 预览里点了元素：清掉搜索，只展开那一组，然后跳过去
  if (pick !== lastPick) {
    setLastPick(pick);
    if (pick) {
      setQuery('');
      setOpen(new Set([pick.section]));
      setJump({ id: pick.section, at: pick.at });
    }
  }

  // 把它滚到列表顶上并闪一下；展开动画期间每帧重新对齐，免得被收起的分组带跑
  useLayoutEffect(() => {
    if (!jump) return;
    const el = sectionRefs.current[jump.id];
    const list = scrollRef.current;
    if (!el || !list) return;
    const pin = () => list.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop - 4) });
    pin();
    let raf = 0;
    const until = performance.now() + SECTION_MS + 80;
    const hold = () => { pin(); if (performance.now() < until) raf = requestAnimationFrame(hold); };
    raf = requestAnimationFrame(hold);
    el.classList.remove('is-flash');
    void el.offsetWidth;
    el.classList.add('is-flash');
    const fade = window.setTimeout(() => el.classList.remove('is-flash'), 1300);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(fade); el.classList.remove('is-flash'); };
  }, [jump]);

  // Esc 关掉面板（搜索框里先清搜索；弹窗、下拉先处理自己的 Esc）
  const closeRef = useRef(props.onClose);
  useEffect(() => { closeRef.current = props.onClose; });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], .wb-control-popover')) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const control = (field: StudioField) => {
    const current = field.get(value);
    const set = (next: unknown) => onChange(field.set(value, next));
    const c = field.control;
    switch (c.kind) {
      case 'theme':
        return <ThemePicker themeId={String(current)} onChange={set} />;
      case 'layout':
        return (
          <div className="ts-layouts" role="radiogroup" aria-label="版式">
            {Object.values(LAYOUT_STYLES).map((item) => (
              <button key={item.id} type="button" role="radio" aria-checked={current === item.id} className="ts-chip" onClick={() => set(item.id)}>{item.name}</button>
            ))}
          </div>
        );
      case 'color':
        return <ColorInput value={current as string | undefined} optional={c.optional} placeholder={c.placeholder} onChange={set} />;
      case 'range':
        return <RangeInput value={current as number | undefined} control={c} onChange={set} />;
      case 'choice':
        return <Segmented label={field.label} value={String(current)} options={c.options} onChange={set} className="ts-seg" />;
      case 'select':
        return (
          <select className="ts-select" aria-label={field.label} value={String(current)} onChange={(event) => set(event.target.value)}>
            {c.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        );
      case 'toggle':
        return <Toggle on={Boolean(current)} label={field.label} onChange={set} />;
    }
  };

  const fieldRow = (field: StudioField) => {
    const isChanged = changed.fields.has(field.id);
    const optional = (field.control.kind === 'color' || field.control.kind === 'range') && field.control.optional;
    const clearable = optional && field.get(value) !== undefined;
    const wide = field.control.kind === 'theme' || field.control.kind === 'layout';
    return (
      <div key={field.id} className={`ts-field${isChanged ? ' is-changed' : ''}${wide ? ' is-wide' : ''}`}>
        <div className="ts-label">
          <span>{field.label}</span>
          {isChanged && (
            <button type="button" className="ts-reset" title="改回打开时的样子" aria-label={`还原${field.label}`} onClick={() => onChange(field.set(value, field.get(origin)))}>
              <RotateCcw size={11} />
            </button>
          )}
        </div>
        <div className="ts-control">
          {control(field)}
          {clearable && <button type="button" className="ts-clear" title="不单独设置，跟随版式" aria-label={`清除${field.label}`} onClick={() => onChange(field.set(value, undefined))}><X size={12} /></button>}
        </div>
        {field.hint && <p className="ts-field-hint">{field.hint}</p>}
      </div>
    );
  };

  const visible = STUDIO_SECTIONS
    .map((section) => ({ section, fields: STUDIO_FIELDS.filter((field) => field.section === section.id && matchField(field, query)) }))
    .filter(({ fields }) => fields.length > 0);

  const save = () => {
    if (props.editing) { props.onSaveEditing(); return; }
    const today = new Date();
    props.onSaveAs(name.trim() || `我的方案 ${today.getMonth() + 1}${String(today.getDate()).padStart(2, '0')}`);
    setName('');
  };

  return (
    <aside className="theme-studio" data-ui-surface aria-label="自己调主题">
      <header className="ts-head">
        <span className="ts-title"><SlidersHorizontal size={14} />自己调</span>
        <span className={`ts-mode${dirty ? ' is-dirty' : ''}`}>{props.editing ? (dirty ? '有改动未存' : '已存') : dirty ? '还没存' : '未改动'}</span>
        <button type="button" className="ts-icon" onClick={props.onClose} aria-label="关闭自己调" title="关闭（Esc）：预览保持现在的样子"><X size={16} /></button>
      </header>

      <div className="ts-top">
        <label className="ts-row">
          <span className="ts-row-label">起点</span>
          <select
            className="ts-select"
            aria-label="从哪套方案开始改"
            value={props.startId ?? ''}
            onChange={async (event) => {
              const scheme = [...props.schemes.featured, ...props.schemes.mine].find((item) => item.id === event.target.value);
              if (!scheme) return;
              if (dirty && !(await confirmDialog({ title: '换一个起点？', message: '现在没存的修改就没了。', confirmLabel: '换', danger: true }))) return;
              props.onStart(scheme);
            }}
          >
            {!props.startId && <option value="">当前样式</option>}
            <optgroup label="精选方案（改完存成新方案）">
              {props.schemes.featured.map((scheme) => <option key={scheme.id} value={scheme.id}>{scheme.name}</option>)}
            </optgroup>
            {props.schemes.mine.length > 0 && (
              <optgroup label="我的方案（可以直接改）">
                {props.schemes.mine.map((scheme) => <option key={scheme.id} value={scheme.id}>{scheme.name}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <label className="ts-row">
          <span className="ts-row-label">名字</span>
          {props.editing
            ? <span className="ts-editing-name" title="保存会更新这个方案">{props.editing.name}</span>
            : <input className="ts-input" value={name} maxLength={40} placeholder="给这套样子起个名字" onChange={(event) => setName(event.target.value)} />}
        </label>
        <label className="ts-search">
          <Search size={14} />
          <input
            className="ts-input"
            value={query}
            placeholder="找一项：行距、颜色、引用…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }}
          />
        </label>
        <p className="ts-tip">点中间预览里的任何元素，直接跳到它的设置。</p>
        <button type="button" className="ts-sniff" onClick={props.onSniff}>
          <Pipette size={13} /><span>有喜欢的公众号文章？<b>从链接扒</b>它的排版</span>
        </button>
      </div>

      <div className="ts-scroll" ref={scrollRef}>
        {!visible.length && (
          <div className="ts-empty">
            没有叫「{query}」的设置项
            <button type="button" onClick={() => setQuery('')}>清除搜索</button>
          </div>
        )}
        {visible.map(({ section, fields }) => {
          const expanded = Boolean(query.trim()) || open.has(section.id);
          const count = changed.counts.get(section.id) ?? 0;
          return (
            <section key={section.id} ref={(el) => { sectionRefs.current[section.id] = el; }} className={`ts-section${expanded ? ' is-open' : ''}`}>
              <button
                type="button"
                className="ts-section-head"
                aria-expanded={expanded}
                onClick={() => setOpen((current) => {
                  const next = new Set(current);
                  if (next.has(section.id)) next.delete(section.id); else next.add(section.id);
                  return next;
                })}
              >
                <ChevronRight size={12} className="ts-caret" />
                <span className="ts-section-title">{section.title}</span>
                {section.hint && <span className="ts-section-sub">{section.hint}</span>}
                {count > 0 && <span className="ts-count" title={`这一组改了 ${count} 项`}>{count}</span>}
              </button>
              <SectionBody open={expanded} render={() => <div className="ts-section-body">{fields.map(fieldRow)}</div>} />
            </section>
          );
        })}
      </div>

      <footer className="ts-foot">
        <button type="button" className="ts-btn" disabled={!dirty} onClick={() => onChange(origin)} title="所有改动退回打开时（或上次保存时）的样子">全部还原</button>
        <span className="ts-grow" />
        {props.editing && <button type="button" className="ts-btn" onClick={() => props.onSaveAs(`${props.editing!.name} 副本`.slice(0, 40))} title="存成一个新方案，原来的不动">另存为</button>}
        <button type="button" className="ts-btn is-primary" disabled={Boolean(props.editing) && !dirty} onClick={save}>
          {props.editing ? '保存' : '存成我的方案'}
        </button>
      </footer>
    </aside>
  );
}
