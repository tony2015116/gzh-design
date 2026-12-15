import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Palette,
  Pencil,
  Pipette,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { STYLE_SCHEMES, type StyleScheme } from '../../core/styleScheme';
import { IMAGE_STYLES, LAYOUT_STYLES } from '../../core/style';
import { THEMES, getTheme } from '../../core/theme';
import { Preview } from '../preview/Preview';
import './scheme-picker.css';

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
  /** 排版跟着文章存时：打开「应用到其他文章」 */
  onApplyToOthers?: () => void;
}

/* ---------------- 分组 ---------------- */

const hexLuminance = (hex: string) => {
  const value = hex.replace('#', '');
  if (value.length !== 6) return 1;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const isDarkScheme = (scheme: StyleScheme) => (
  scheme.layoutId === 'dark' || hexLuminance(scheme.preview.paper) < 0.4
);

/** 精选方案按用途分组（同 Mars 的「浅色 / 深色 / Punk」分组思路） */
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
  const light = rest.filter((scheme) => !isDarkScheme(scheme));
  const dark = rest.filter(isDarkScheme);
  if (light.length) groups.push({ title: '更多', items: light });
  if (dark.length) groups.push({ title: '深色', items: dark });
  return groups.filter((group) => group.items.length > 0);
}

/* ---------------- 缩略图：用真实渲染器排一篇小文章 ----------------
   和 Mars 一样：卡片里不是手画的示意，而是同一套 Preview 组件按 360px 文章宽度
   排出来、再按卡片宽度等比缩小的真文章 —— 看到的就是切过去的样子。
   样文刻意只有四块（标题 / 正文 / 引用 / 列表），保证 9:8 的卡片里能放下。 */

const SAMPLE = `## 标题示例

这是一段正文，用来看清这套方案的**字号、行距和配色**，以及[链接](https://mp.weixin.qq.com)长什么样。

> 引用里的一句话。

- 列表的一项
`;

const SchemeThumb = memo(function SchemeThumb({ scheme }: { scheme: StyleScheme }) {
  return (
    <span className="scheme-thumb" style={{ background: scheme.preview.paper }} aria-hidden="true">
      <span className="scheme-thumb-page">
        <Preview
          markdown={SAMPLE}
          theme={getTheme(scheme.themeId) || THEMES.emerald}
          layoutStyle={LAYOUT_STYLES[scheme.layoutId] || LAYOUT_STYLES.minimalist}
          imageStyle={IMAGE_STYLES[scheme.imageStyleId] || IMAGE_STYLES.default}
          emphasis={scheme.emphasis}
          typography={scheme.typography}
          componentStyle={scheme.componentStyle}
          elementStyle={scheme.elementStyle}
          linkFootnotes={false}
        />
      </span>
    </span>
  );
});

/** 缩放比 = 卡片实际宽度 / 360。CSS 没法把两个长度相除成 scale() 要的数，所以量一下写回去 */
function useThumbScale(deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = ref.current;
    const thumb = list?.querySelector<HTMLElement>('.scheme-thumb');
    if (!list || !thumb) return;
    const page = parseFloat(getComputedStyle(list).getPropertyValue('--thumb-page')) || 360;
    const fit = (width: number) => {
      if (width > 0) list.style.setProperty('--thumb-scale', String(width / page));
    };
    // offsetWidth 不受弹出动画的 scale 影响
    fit(thumb.offsetWidth);
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0];
      fit(box ? box.inlineSize : (entry.target as HTMLElement).offsetWidth);
    });
    observer.observe(thumb);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return ref;
}

/* ---------------- 卡片 ---------------- */

interface SchemeCardProps {
  scheme: StyleScheme;
  selected: boolean;
  editing: boolean;
  onApply: (scheme: StyleScheme) => void;
  children?: React.ReactNode;
}

function SchemeCard({ scheme, selected, editing, onApply, children }: SchemeCardProps) {
  return (
    <div className={`scheme-slot${children ? ' has-acts' : ''}`}>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={`应用方案 ${scheme.name}`}
        aria-pressed={selected}
        title={`${scheme.name} — ${scheme.description}`}
        className={`scheme-card${selected ? ' active' : ''}${editing ? ' editing' : ''}`}
        onClick={() => onApply(scheme)}
      >
        <SchemeThumb scheme={scheme} />
        {editing ? (
          <span className="scheme-tag">编辑中</span>
        ) : selected && (
          <span className="scheme-check" aria-hidden="true"><Check size={9} strokeWidth={3.5} /></span>
        )}
        <span className="scheme-card-name">{scheme.name}</span>
      </button>
      {/* 按钮放在卡片底部专门留出的一行里，不压住缩略图和名称 */}
      {children && <div className="scheme-acts">{children}</div>}
    </div>
  );
}

/* ---------------- 面板 ---------------- */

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
  onApplyToOthers,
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
  const listRef = useThumbScale([open, tab, customSchemes.length]);
  const allSchemes = [...STYLE_SCHEMES, ...customSchemes];
  const activeScheme = allSchemes.find((scheme) => scheme.id === activeSchemeId);
  const editingScheme = customSchemes.find((scheme) => scheme.id === editingSchemeId);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
    };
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
        <div className="lb-mars scheme-pop wb-control-popover" role="dialog" aria-label="文章主题">
          {onApplyToOthers && (
            <div className="scheme-own">
              <p>改排版只影响<b>这篇文章</b>，切到别的文章会换成它自己的。<br />新建的文章沿用当前这套。</p>
              <button type="button" className="m-btn" onClick={() => { setOpen(false); onApplyToOthers(); }}>应用到其他文章…</button>
            </div>
          )}
          <div className="scheme-head">
            <span className="eyebrow">文章主题</span>
            <button type="button" className="m-btn" onClick={() => setCreating((current) => !current)}>
              <Plus size={12} />
              保存当前
            </button>
          </div>

          {(onStudio || onSniff) && (
            <div className="scheme-ways">
              {onStudio && (
                <button type="button" className="scheme-way" title="从当前样子出发，主题色、版式、密度、字体间距、强调、组件都能改" onClick={() => { setOpen(false); onStudio(); }}>
                  <SlidersHorizontal size={13} />自己调
                </button>
              )}
              {onSniff && (
                <button type="button" className="scheme-way" title="粘一篇排版好看的公众号文章，把它的排版扒成方案" onClick={() => { setOpen(false); onSniff(); }}>
                  <Pipette size={13} />从链接扒
                </button>
              )}
            </div>
          )}

          {creating && (
            <div className="scheme-inline">
              <input
                autoFocus
                value={schemeName}
                onChange={(event) => setSchemeName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleCreate();
                  if (event.key === 'Escape') setCreating(false);
                }}
                placeholder="给当前组合起个名字"
                maxLength={40}
                className="m-input"
                aria-label="方案名称"
              />
              <button type="button" className="m-btn primary" onClick={handleCreate} disabled={!schemeName.trim()}>保存</button>
            </div>
          )}

          {editingScheme && (
            <div className="scheme-note">
              <strong>正在编辑：{editingScheme.name}</strong>
              {editingDirty ? '有未保存的修改，保存后会更新这个方案。' : '已保存，可以继续调整。'}
              <div className="row">
                <button type="button" className="m-btn primary" onClick={onSaveEditing} disabled={!editingDirty}>
                  <Save size={12} />保存修改
                </button>
                <button type="button" className="m-btn" onClick={() => setSavingAs((current) => !current)}>另存为</button>
                <button type="button" className="m-btn" onClick={onResetEditing} disabled={!editingDirty}>
                  <RotateCcw size={12} />恢复
                </button>
              </div>
              {savingAs && (
                <div className="scheme-inline" style={{ margin: '8px 0 0' }}>
                  <input
                    autoFocus
                    value={saveAsName}
                    onChange={(event) => setSaveAsName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') handleSaveAs();
                      if (event.key === 'Escape') setSavingAs(false);
                    }}
                    placeholder="新方案名称"
                    maxLength={40}
                    className="m-input"
                    aria-label="另存为方案名称"
                  />
                  <button type="button" className="m-btn primary" onClick={handleSaveAs} disabled={!saveAsName.trim()}>创建</button>
                </div>
              )}
            </div>
          )}

          <div className="segmented" style={{ ['--seg-n' as string]: 2, ['--seg-i' as string]: tab === 'featured' ? 0 : 1 }}>
            <button type="button" className={`seg-btn${tab === 'featured' ? ' active' : ''}`} onClick={() => setTab('featured')}>精选方案</button>
            <button type="button" className={`seg-btn${tab === 'mine' ? ' active' : ''}`} onClick={() => setTab('mine')}>
              我的方案<span className="seg-count">{customSchemes.length}</span>
            </button>
          </div>

          {tab === 'mine' && (
            <div className="scheme-toolrow">
              <input
                ref={importRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => void handleImportFile(event.target.files?.[0])}
              />
              <button type="button" className="m-link" onClick={() => importRef.current?.click()}><Upload size={11} />导入</button>
              <button type="button" className="m-link" onClick={onExport} disabled={customSchemes.length === 0}><Download size={11} />导出</button>
            </div>
          )}

          <div className="scheme-list" ref={listRef} role="radiogroup" aria-label="风格方案">
            {tab === 'featured' ? (
              groupFeatured(STYLE_SCHEMES).map((group) => (
                <div key={group.title}>
                  <div className="scheme-sub">{group.title}</div>
                  <div className="scheme-grid">
                    {group.items.map((scheme) => (
                      <SchemeCard key={scheme.id} scheme={scheme} selected={scheme.id === activeSchemeId} editing={false} onApply={onApply}>
                        <button
                          type="button"
                          className="scheme-act"
                          aria-label={`复制并编辑方案 ${scheme.name}`}
                          title="复制并编辑（精选方案不能直接改，会复制一份到「我的方案」）"
                          onClick={() => { onEditFeatured(scheme); setTab('mine'); }}
                        >
                          <Pencil size={11} />
                        </button>
                      </SchemeCard>
                    ))}
                  </div>
                </div>
              ))
            ) : customSchemes.length > 0 ? (
              <div className="scheme-grid">
                {customSchemes.map((scheme, index) => (
                  <SchemeCard
                    key={scheme.id}
                    scheme={scheme}
                    selected={scheme.id === activeSchemeId}
                    editing={scheme.id === editingSchemeId}
                    onApply={onApply}
                  >
                    <button type="button" className="scheme-act is-move" onClick={() => onMove(scheme.id, -1)} disabled={index === 0} aria-label={`前移方案 ${scheme.name}`} title="前移"><ChevronLeft size={12} /></button>
                    <button type="button" className="scheme-act is-move" onClick={() => onMove(scheme.id, 1)} disabled={index === customSchemes.length - 1} aria-label={`后移方案 ${scheme.name}`} title="后移"><ChevronRight size={12} /></button>
                    <button type="button" className="scheme-act" onClick={() => onEdit(scheme)} aria-label={`编辑方案 ${scheme.name}`} title="编辑"><Pencil size={11} /></button>
                    <button type="button" className="scheme-act" onClick={() => onDuplicate(scheme)} aria-label={`复制方案 ${scheme.name}`} title="复制"><Copy size={11} /></button>
                    <button type="button" className="scheme-act danger" onClick={() => setPendingDeleteId(scheme.id)} aria-label={`删除方案 ${scheme.name}`} title="删除"><Trash2 size={11} /></button>
                  </SchemeCard>
                ))}
              </div>
            ) : (
              <div className="scheme-empty">
                <b>还没有自己的方案</b>
                点上面「保存当前」，或在精选方案上点 ✎ 复制一份
              </div>
            )}
          </div>

          {pendingDeleteId && (
            <div className="scheme-confirm">
              <span>删掉这个方案？</span>
              <div className="row">
                <button type="button" className="m-btn" onClick={() => setPendingDeleteId(null)}>取消</button>
                <button
                  type="button"
                  className="m-btn"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => { onDelete(pendingDeleteId); setPendingDeleteId(null); }}
                >
                  删除
                </button>
              </div>
            </div>
          )}

          <div className="scheme-foot">点卡片直接套用。个人方案存在本机，可导出 JSON 备份。</div>
        </div>
      )}
    </div>
  );
}
