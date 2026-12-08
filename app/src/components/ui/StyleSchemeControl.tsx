import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  LayoutGrid,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  Pipette,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { STYLE_SCHEMES, type StyleScheme } from '../../core/styleScheme';

interface StyleSchemeControlProps {
  activeSchemeId?: string;
  customSchemes: StyleScheme[];
  editingSchemeId?: string | null;
  editingDirty?: boolean;
  onApply: (scheme: StyleScheme) => void;
  onCreate: (name: string) => void;
  onEdit: (scheme: StyleScheme) => void;
  onEditFeatured: (scheme: StyleScheme) => void;
  onDuplicate: (scheme: StyleScheme) => void;
  onDelete: (schemeId: string) => void;
  onMove: (schemeId: string, direction: -1 | 1) => void;
  onSaveEditing: () => void;
  onSaveAs: (name: string) => void;
  onResetEditing: () => void;
  onImport: (raw: string) => void;
  onExport: () => void;
  /** 打开「从公众号文章生成方案」 */
  onSniff?: () => void;
  /** 打开「自己调」侧栏 */
  onStudio?: () => void;
}

interface SchemeCardProps {
  scheme: StyleScheme;
  selected: boolean;
  editing: boolean;
  actions: ReactNode;
  onApply: (scheme: StyleScheme) => void;
}

/* ---------------- Mars 风格的「真实迷你文章」预览 ---------------- */

type Mode = 'light' | 'dark';

const hexLuminance = (hex: string) => {
  const value = hex.replace('#', '');
  if (value.length !== 6) return 1;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const schemeMode = (scheme: StyleScheme): Mode => (
  scheme.layoutId === 'dark' || hexLuminance(scheme.preview.paper) < 0.4 ? 'dark' : 'light'
);

/** 精选方案按用途分组（和 Mars 的「浅色 / 深色」分组同一思路） */
const FEATURED_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: '简约通用', ids: ['jade-business', 'amber-report', 'marketing-trust'] },
  { title: '杂志文艺', ids: ['ocean-editorial', 'jade-classic', 'marketing-story', 'swiss-print'] },
  { title: '活泼醒目', ids: ['violet-tech', 'cherry-friendly', 'marketing-pop'] },
];

function groupFeatured(schemes: StyleScheme[]) {
  const used = new Set<string>();
  const groups = FEATURED_GROUPS.map((group) => {
    const items = group.ids
      .map((id) => schemes.find((scheme) => scheme.id === id))
      .filter((scheme): scheme is StyleScheme => Boolean(scheme));
    items.forEach((scheme) => used.add(scheme.id));
    return { title: group.title, items };
  });
  const rest = schemes.filter((scheme) => !used.has(scheme.id));
  const light = rest.filter((scheme) => schemeMode(scheme) === 'light');
  const dark = rest.filter((scheme) => schemeMode(scheme) === 'dark');
  if (light.length) groups.push({ title: '更多', items: light });
  if (dark.length) groups.push({ title: '深色', items: dark });
  return groups.filter((group) => group.items.length > 0);
}

const SERIF = '"Songti SC", "Noto Serif SC", "Source Han Serif SC", STSong, serif';
const SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", sans-serif';
const MONO = '"SF Mono", Menlo, Consolas, monospace';

function previewFont(scheme: StyleScheme) {
  const id = scheme.typography.fontFamilyId;
  if (id === 'reading-serif') return SERIF;
  if (id === 'follow-layout') return ['classic', 'literary', 'magazine'].includes(scheme.layoutId) ? SERIF : SANS;
  return SANS;
}

function emphasisStyle(scheme: StyleScheme, accent: string): CSSProperties {
  const color = scheme.emphasis.color;
  const styleId = scheme.emphasis.styleId === 'follow-layout'
    ? (scheme.layoutId === 'swiss' ? 'light-band' : 'soft-fill')
    : scheme.emphasis.styleId;
  const base: CSSProperties = { fontWeight: 700, color: accent, padding: '0 1px' };
  if (styleId === 'gradient') return { ...base, background: `linear-gradient(90deg, ${color}, transparent)` };
  if (styleId === 'soft-fill') return { ...base, background: color, borderRadius: 2 };
  if (styleId === 'light-band') return { ...base, background: `linear-gradient(transparent 55%, ${color} 55%)` };
  if (styleId === 'underline') return { ...base, borderBottom: `2px solid ${color}` };
  return base;
}

function PreviewHeading({ scheme, ink, accent, soft, dark }: { scheme: StyleScheme; ink: string; accent: string; soft: string; dark: boolean }) {
  const text = '标题示例';
  const common: CSSProperties = { fontSize: 13.5, fontWeight: Number(scheme.typography.headingWeight) >= 800 ? 800 : 700, lineHeight: 1.35, color: ink, marginBottom: 7 };
  switch (scheme.layoutId) {
    case 'magazine':
      return <div style={{ ...common, textAlign: 'center' }}><span style={{ borderBottom: `1.5px solid ${accent}`, paddingBottom: 2 }}>{text}</span></div>;
    case 'classic':
    case 'literary':
      return (
        <div style={{ ...common, textAlign: 'center' }}>
          <span style={{ display: 'inline-block', borderBottom: `1px solid ${soft}`, padding: '0 6px 2px', boxShadow: `0 2px 0 -1px ${accent}` }}>{text}</span>
        </div>
      );
    case 'swiss':
      return (
        <div style={{ ...common, borderTop: `1.5px solid ${ink}`, paddingTop: 4 }}>
          <span style={{ color: accent, fontFamily: MONO, marginRight: 5 }}>01</span>{text}
        </div>
      );
    case 'tech':
      return <div style={common}><span style={{ color: accent, fontFamily: MONO, marginRight: 4 }}>#</span>{text}</div>;
    case 'cute':
      return (
        <div style={common}>
          <span style={{ background: soft, borderRadius: 999, padding: '2px 8px' }}>
            <span style={{ color: accent, marginRight: 4 }}>❀</span>{text}
          </span>
        </div>
      );
    case 'dark':
      return <div style={{ ...common, borderLeft: `3px solid ${accent}`, paddingLeft: 6 }}>{text}</div>;
    default:
      return (
        <div style={common}>
          <span style={{ color: accent, fontWeight: 900, marginRight: 5 }}>01</span>
          <span style={{ borderBottom: dark ? undefined : `1.5px solid ${soft}` }}>{text}</span>
        </div>
      );
  }
}

function PreviewQuote({ scheme, ink, accent, soft, dark }: { scheme: StyleScheme; ink: string; accent: string; soft: string; dark: boolean }) {
  const followed: Record<string, string> = {
    magazine: 'editorial', classic: 'editorial', literary: 'editorial', swiss: 'editorial', cute: 'soft-card',
  };
  const quoteStyle = scheme.componentStyle.quoteStyle === 'follow-layout'
    ? followed[scheme.layoutId] ?? 'accent-line'
    : scheme.componentStyle.quoteStyle;
  const radius = scheme.componentStyle.componentRadius === 'square' ? 0 : scheme.componentStyle.componentRadius === 'rounded' ? 8 : 4;
  const base: CSSProperties = { fontSize: 9, lineHeight: 1.6, color: ink, opacity: 0.85, margin: '8px 0' };

  if (quoteStyle === 'editorial') {
    return <div style={{ ...base, textAlign: 'center', fontStyle: 'italic', padding: '6px 4px', borderTop: `1px solid ${accent}55`, borderBottom: `1px solid ${accent}55` }}>引用里的一句话。</div>;
  }
  if (quoteStyle === 'soft-card') {
    return <div style={{ ...base, padding: '6px 9px', background: dark ? `${accent}22` : `${accent}12`, border: `1px solid ${accent}30`, borderRadius: Math.max(radius, 6) }}>引用里的一句话。</div>;
  }
  if (quoteStyle === 'spotlight') {
    return (
      <div style={{ ...base, textAlign: 'center', fontSize: 10.5, fontWeight: 700, opacity: 1, padding: '2px 0' }}>
        <span style={{ color: accent, marginRight: 2 }}>“</span>引用里的一句话<span style={{ color: accent, marginLeft: 2 }}>”</span>
      </div>
    );
  }
  return <div style={{ ...base, padding: '6px 9px', background: dark ? 'rgba(255,255,255,0.05)' : soft + '55', borderLeft: `3px solid ${accent}`, borderRadius: radius }}>引用里的一句话。</div>;
}

const LIST_MARKERS: Record<string, string> = { tech: '›', classic: '○', literary: '○', swiss: '—', cute: '✿', magazine: '·' };

function SchemePreview({ scheme }: { scheme: StyleScheme }) {
  const { paper, ink, accent, soft } = scheme.preview;
  const dark = schemeMode(scheme) === 'dark';

  return (
    <div
      className="scheme-preview pointer-events-none relative h-[89px] overflow-hidden text-left"
      style={{ background: paper, color: ink, fontFamily: previewFont(scheme) }}
      aria-hidden="true"
    >
      {/* 和 Mars 一样：按正常尺寸排一小段文章，再整体缩小一半，字更细更精致 */}
      <div style={{ width: '200%', padding: '14px 14px 0', transform: 'scale(0.5)', transformOrigin: '0 0' }}>
      <PreviewHeading scheme={scheme} ink={ink} accent={accent} soft={soft} dark={dark} />
      <p style={{ fontSize: 9, lineHeight: 1.75, margin: 0, opacity: 0.92, textAlign: scheme.layoutId === 'classic' ? 'justify' : 'left' }}>
        这是一段正文，用来看清这套主题的<span style={emphasisStyle(scheme, accent)}>字号</span>、
        <b>行距和配色</b>，以及<span style={{ color: accent, borderBottom: `1px solid ${accent}` }}>链接</span>长什么样。
      </p>
      <PreviewQuote scheme={scheme} ink={ink} accent={accent} soft={soft} dark={dark} />
      <div style={{ fontSize: 9, display: 'flex', alignItems: 'center', gap: 5, opacity: 0.9 }}>
        <span style={{ color: accent, fontWeight: 700 }}>{LIST_MARKERS[scheme.layoutId] ?? '•'}</span>
        列表的一项
      </div>
      </div>
    </div>
  );
}


function SchemeCard({ scheme, selected, editing, actions, onApply }: SchemeCardProps) {
  const accent = scheme.preview.accent;
  return (
    <div
      className={`scheme-card group relative overflow-hidden rounded-[9px] border bg-[#FDFBF8] transition-colors ${
        editing
          ? 'border-amber-300 ring-1 ring-amber-200'
          : selected
          ? 'ring-1'
          : 'border-[#EDEBE8] hover:border-[#D9D5CE]'
      }`}
      style={selected && !editing ? { borderColor: accent, ['--tw-ring-color' as string]: `${accent}40` } : undefined}
      title={scheme.description}
    >
      <button
        type="button"
        onClick={() => onApply(scheme)}
        className="block w-full text-left"
        aria-label={`应用方案 ${scheme.name}`}
        aria-pressed={selected}
      >
        <SchemePreview scheme={scheme} />
        <div className="flex h-[28px] items-center gap-1 border-t border-[#F1EEEA] px-2">
          <span className="truncate text-[12px] text-[#6D6A61]">{scheme.name}</span>
          {editing ? (
            <span className="shrink-0 rounded-full bg-amber-100 px-1 text-[9px] text-amber-700">编辑中</span>
          ) : selected && (
            <span className="flex h-3 w-3 shrink-0 items-center justify-center rounded-full text-white" style={{ background: accent }}>
              <Check className="h-2 w-2" />
            </span>
          )}
        </div>
      </button>
      {actions && (
        <div className="absolute right-1 top-1 flex items-center rounded-md border border-black/5 bg-white/95 p-px opacity-0 shadow-sm backdrop-blur transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {actions}
        </div>
      )}
    </div>
  );
}

const gridClass = 'grid grid-cols-4 gap-[7px]';

function GroupTitle({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 mt-3 text-[11.5px] font-semibold tracking-[0.06em] text-[#7C786E] first:mt-0">{children}</div>;
}

const actionButtonClass = 'flex h-[18px] w-[18px] items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-30';

export function StyleSchemeControl({
  activeSchemeId,
  customSchemes,
  editingSchemeId,
  editingDirty = false,
  onApply,
  onCreate,
  onEdit,
  onEditFeatured,
  onDuplicate,
  onDelete,
  onMove,
  onSaveEditing,
  onSaveAs,
  onResetEditing,
  onImport,
  onExport,
  onSniff,
  onStudio,
}: StyleSchemeControlProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'featured' | 'mine'>('featured');
  const [creating, setCreating] = useState(false);
  const [schemeName, setSchemeName] = useState('');
  const [savingAs, setSavingAs] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const allSchemes = [...STYLE_SCHEMES, ...customSchemes];
  const activeScheme = allSchemes.find((scheme) => scheme.id === activeSchemeId);
  const editingScheme = customSchemes.find((scheme) => scheme.id === editingSchemeId);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const handleCreate = () => {
    const name = schemeName.trim();
    if (!name) return;
    onCreate(name);
    setSchemeName('');
    setCreating(false);
    setTab('mine');
  };

  const handleSaveAs = () => {
    const name = saveAsName.trim();
    if (!name) return;
    onSaveAs(name);
    setSaveAsName('');
    setSavingAs(false);
  };

  const handleImportFile = async (file?: File) => {
    if (!file) return;
    onImport(await file.text());
    if (importRef.current) importRef.current.value = '';
    setTab('mine');
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-semibold shadow-sm transition-colors ${
          activeScheme
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:bg-gray-50'
        }`}
        aria-label="选择整套风格方案"
        aria-expanded={open}
        title={activeScheme ? `当前方案：${activeScheme.name}` : '当前为自定义组合'}
      >
        <Palette className="h-3.5 w-3.5 shrink-0" />
        <span className="max-w-[7.5em] truncate">{activeScheme ? activeScheme.name : '方案'}</span>
        <ChevronDown className={`h-3 w-3 shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="wb-control-popover scheme-popover absolute right-0 top-9 z-50 flex max-h-[min(680px,calc(100vh-80px))] w-[min(448px,calc(100vw-24px))] flex-col rounded-xl border border-[#EBE8E5] bg-[#FFFDFA] p-3.5 shadow-[0_12px_32px_-8px_rgba(60,50,40,0.18)]">
          <div className="mb-2.5 flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-[12px] font-semibold tracking-[0.04em] text-[#7C786E]">
                文章主题
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCreating((current) => !current)}
              className="flex h-6 items-center gap-1 rounded-md border border-[#E3DFD8] px-2 text-[11px] text-[#6D6A61] hover:bg-[#F3F0EB]"
            >
              <Plus className="h-3 w-3" />
              保存当前
            </button>
          </div>

          {(onStudio || onSniff) && (
            <div className="theme-ways scheme-ways">
              {onStudio && (
                <button type="button" className="theme-way" title="从当前样子出发，主题色（可任选颜色）、版式、密度、字体间距、强调、组件都能改" onClick={() => { setOpen(false); onStudio(); }}>
                  <SlidersHorizontal className="h-4 w-4" />自己调
                </button>
              )}
              {onSniff && (
                <button type="button" className="theme-way" title="粘一篇排版好看的公众号文章，把它的排版扒成方案" onClick={() => { setOpen(false); onSniff(); }}>
                  <Pipette className="h-4 w-4" />从链接扒
                </button>
              )}
            </div>
          )}

          {creating && (
            <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50/60 p-2">
              <input
                autoFocus
                value={schemeName}
                onChange={(event) => setSchemeName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleCreate();
                  if (event.key === 'Escape') setCreating(false);
                }}
                placeholder="输入方案名称"
                maxLength={40}
                className="min-w-0 flex-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 outline-none focus:border-emerald-400"
                aria-label="方案名称"
              />
              <button
                type="button"
                onClick={handleCreate}
                disabled={!schemeName.trim()}
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                创建
              </button>
            </div>
          )}

          {editingScheme && (
            <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <Pencil className="h-3.5 w-3.5" />
                    正在编辑：{editingScheme.name}
                  </div>
                  <div className="mt-1 text-[10px] text-amber-700">
                    {editingDirty ? '有未保存修改，保存后会更新本地方案。' : '已保存，可继续调整排版配置。'}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onSaveEditing}
                    disabled={!editingDirty}
                    className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[10px] font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Save className="h-3 w-3" />
                    保存修改
                  </button>
                  <button
                    type="button"
                    onClick={() => setSavingAs((current) => !current)}
                    className="rounded-lg border border-amber-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    另存为
                  </button>
                  <button
                    type="button"
                    onClick={onResetEditing}
                    disabled={!editingDirty}
                    className="flex items-center gap-1 rounded-lg border border-amber-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复
                  </button>
                </div>
              </div>
              {savingAs && (
                <div className="mt-2 flex items-center gap-2 border-t border-amber-200/70 pt-2">
                  <input
                    autoFocus
                    value={saveAsName}
                    onChange={(event) => setSaveAsName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') handleSaveAs();
                      if (event.key === 'Escape') setSavingAs(false);
                    }}
                    placeholder="输入新方案名称"
                    maxLength={40}
                    className="min-w-0 flex-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 outline-none focus:border-amber-400"
                    aria-label="另存为方案名称"
                  />
                  <button
                    type="button"
                    onClick={handleSaveAs}
                    disabled={!saveAsName.trim()}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    创建
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="mb-2.5 flex items-center justify-between border-b border-[#EFECE7]">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setTab('featured')}
                className={`border-b-[1.5px] pb-1.5 text-[12px] ${tab === 'featured' ? 'border-[#4A4740] font-semibold text-[#3F3C36]' : 'border-transparent text-[#A9A49A]'}`}
              >
                精选方案
              </button>
              <button
                type="button"
                onClick={() => setTab('mine')}
                className={`border-b-[1.5px] pb-1.5 text-[12px] ${tab === 'mine' ? 'border-[#4A4740] font-semibold text-[#3F3C36]' : 'border-transparent text-[#A9A49A]'}`}
              >
                我的方案 {customSchemes.length}
              </button>
            </div>

            {tab === 'mine' && (
              <div className="flex items-center gap-1 pb-1.5">
                <input
                  ref={importRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(event) => void handleImportFile(event.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => importRef.current?.click()}
                  className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                >
                  <Upload className="h-3 w-3" />
                  导入
                </button>
                <button
                  type="button"
                  onClick={onExport}
                  disabled={customSchemes.length === 0}
                  className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Download className="h-3 w-3" />
                  导出
                </button>
              </div>
            )}
          </div>

          {tab === 'featured' ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {groupFeatured(STYLE_SCHEMES).map((group) => (
                <section key={group.title} className="mb-2.5">
                  <GroupTitle>{group.title}</GroupTitle>
                  <div className={gridClass}>
                    {group.items.map((scheme) => (
                      <SchemeCard
                        key={scheme.id}
                        scheme={scheme}
                        selected={scheme.id === activeSchemeId}
                        editing={false}
                        onApply={onApply}
                        actions={(
                          <button
                            type="button"
                            onClick={() => {
                              onEditFeatured(scheme);
                              setTab('mine');
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded text-[#6D6A61] hover:bg-[#F3F0EB] hover:text-gray-900"
                            aria-label={`复制并编辑方案 ${scheme.name}`}
                            title="复制并编辑（精选方案不能直接改，会复制一份到「我的方案」）"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : customSchemes.length > 0 ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <div className={gridClass}>
              {customSchemes.map((scheme, index) => (
                <SchemeCard
                  key={scheme.id}
                  scheme={scheme}
                  selected={scheme.id === activeSchemeId}
                  editing={scheme.id === editingSchemeId}
                  onApply={onApply}
                  actions={(
                    <>
                      <button type="button" onClick={() => onMove(scheme.id, -1)} disabled={index === 0} className={actionButtonClass} aria-label={`前移方案 ${scheme.name}`}>
                        <ChevronLeft className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => onMove(scheme.id, 1)} disabled={index === customSchemes.length - 1} className={actionButtonClass} aria-label={`后移方案 ${scheme.name}`}>
                        <ChevronRight className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => onEdit(scheme)} className={actionButtonClass} aria-label={`编辑方案 ${scheme.name}`}>
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => onDuplicate(scheme)} className={actionButtonClass} aria-label={`复制方案 ${scheme.name}`}>
                        <Copy className="h-3 w-3" />
                      </button>
                      <button type="button" onClick={() => setPendingDeleteId(scheme.id)} className={`${actionButtonClass} hover:bg-rose-50 hover:text-rose-600`} aria-label={`删除方案 ${scheme.name}`}>
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  )}
                />
              ))}
            </div>
            </div>
          ) : (
            <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50/60 text-center">
              <LayoutGrid className="h-7 w-7 text-gray-300" />
              <p className="mt-2 text-xs font-semibold text-gray-500">还没有个人方案</p>
              <p className="mt-1 text-[10px] text-gray-400">保存当前组合，或从精选方案复制一份</p>
            </div>
          )}

          {pendingDeleteId && (
            <div className="mt-3 flex items-center justify-between rounded-lg border border-rose-100 bg-rose-50 px-3 py-2">
              <span className="text-[11px] font-medium text-rose-700">确认删除这个本地方案？</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPendingDeleteId(null)} className="text-[11px] text-gray-500">取消</button>
                <button
                  type="button"
                  onClick={() => {
                    onDelete(pendingDeleteId);
                    setPendingDeleteId(null);
                  }}
                  className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white"
                >
                  确认删除
                </button>
              </div>
            </div>
          )}

          <div className="mt-2.5 border-t border-[#F4F2EF] pt-2 text-[11px] leading-4 text-[#A9A49A]">
            点卡片直接套用，悬停可复制并编辑。个人方案存在本机，可导出 JSON 备份。
          </div>
        </div>
      )}
    </div>
  );
}
