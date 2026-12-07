/**
 * 「自己调」（参考 Mars 的主题工作室）：把主题色、版式、密度、字体间距、文字强调、组件外观
 * 放进同一个侧栏，边调边看右侧预览，调好存成「我的方案」。
 *
 * 打开时记下当时的样子，点「放弃修改」就回到打开前；主题色除了预设，还能任选一个颜色。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Check, Pipette, Palette, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { Segmented } from '../../components/ui/Segmented';
import { TypographySettings } from '../../components/ui/TypographyControl';
import { EmphasisSettings } from '../../components/ui/EmphasisControl';
import { ComponentStyleSettings } from '../../components/ui/ComponentStyleControl';
import { DENSITIES, type DensityId } from '../../core/density';
import { THEMES, createCustomTheme, isCustomThemeId, normalizeHex, type Theme } from '../../core/theme';
import { IMAGE_STYLES, LAYOUT_STYLES, type ImageStyle, type LayoutStyle } from '../../core/style';
import type { EmphasisConfig } from '../../core/emphasis';
import type { TypographyConfig } from '../../core/typography';
import type { ComponentStyleConfig } from '../../core/componentStyle';
import './theme-studio.css';

export interface ThemeStudioProps {
  /** 从哪个方案出发（标题里显示） */
  baseName: string;
  theme: Theme;
  layout: LayoutStyle;
  imageStyle: ImageStyle;
  emphasis: EmphasisConfig;
  typography: TypographyConfig;
  componentStyle: ComponentStyleConfig;
  density: DensityId;
  linkFootnotes: boolean;
  onTheme: (theme: Theme) => void;
  onLayout: (layout: LayoutStyle) => void;
  onImageStyle: (style: ImageStyle) => void;
  onEmphasis: (value: EmphasisConfig) => void;
  onTypography: (value: TypographyConfig) => void;
  onComponentStyle: (value: ComponentStyleConfig) => void;
  onDensity: (value: DensityId) => void;
  onLinkFootnotes: (value: boolean) => void;
  /** 正在编辑的「我的方案」：有它时主按钮是保存到这个方案 */
  editing?: { name: string; dirty: boolean };
  /** 和打开时相比有没有改过 */
  changed: boolean;
  /** 打开「从链接扒」 */
  onSniff: () => void;
  onSaveEditing: () => void;
  onSaveAs: (name: string) => void;
  /** 回到打开前的样子并关闭 */
  onDiscard: () => void;
  onClose: () => void;
}

type Section = 'color' | 'layout' | 'type' | 'emphasis' | 'component';

export function ThemeStudio(props: ThemeStudioProps) {
  const { theme, layout, editing, changed } = props;
  const [name, setName] = useState('');
  // 色值输入框：正在输入时显示输入的内容，主题色从别处变了就跟着变
  const [hexInput, setHexInput] = useState({ for: theme.primary, value: theme.primary });
  const hexDraft = hexInput.for === theme.primary ? hexInput.value : theme.primary;
  const setHexDraft = (value: string) => setHexInput({ for: theme.primary, value });
  const [open, setOpen] = useState<Record<Section, boolean>>({ color: true, layout: true, type: true, emphasis: false, component: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], .wb-control-popover')) return;
      event.preventDefault();
      props.onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [props]);

  const pickColor = (value: string) => {
    const hex = normalizeHex(value);
    if (!hex) return;
    const preset = Object.values(THEMES).find((item) => item.primary.toUpperCase() === hex);
    props.onTheme(preset ?? createCustomTheme(hex));
  };

  const section = (id: Section, title: string, children: ReactNode, extra?: ReactNode) => (
    <section className="ts-section">
      <div className="ts-section-head">
        <button type="button" className="ts-section-toggle" aria-expanded={open[id]} onClick={() => setOpen((current) => ({ ...current, [id]: !current[id] }))}>
          <span className="ts-caret" aria-hidden>▸</span>{title}
        </button>
        {extra}
      </div>
      {open[id] && <div className="ts-section-body">{children}</div>}
    </section>
  );

  const custom = isCustomThemeId(theme.id);
  const saveName = name.trim() || `我的方案 ${new Date().getMonth() + 1}${String(new Date().getDate()).padStart(2, '0')}`;

  return (
    <aside className="theme-studio" data-ui-surface aria-label="自己调主题">
      <header className="ts-head">
        <div>
          <div className="ts-title"><SlidersHorizontal size={15} />自己调</div>
          <div className="ts-sub">从「{props.baseName}」出发，改动立刻显示在预览里</div>
        </div>
        <button type="button" className="ts-icon" onClick={props.onClose} aria-label="关闭自己调" title="关闭（Esc）：保留当前的样子"><X size={16} /></button>
      </header>

      <div className="ts-scroll">
        <button type="button" className="ts-sniff" onClick={props.onSniff}>
          <Pipette size={14} />
          <span>有喜欢的公众号文章？<b>从链接扒</b>它的排版</span>
        </button>

        {section('color', '主题色', (
          <>
            <div className="ts-swatches" role="radiogroup" aria-label="主题色">
              {Object.values(THEMES).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={theme.id === item.id}
                  className="ts-swatch"
                  style={{ background: item.primary }}
                  title={item.name}
                  aria-label={item.name}
                  onClick={() => props.onTheme(item)}
                >
                  {theme.id === item.id && <Check size={12} />}
                </button>
              ))}
              <label className={`ts-swatch is-picker${custom ? ' is-active' : ''}`} title="任选一个颜色" style={custom ? { background: theme.primary } : undefined}>
                {custom ? <Check size={12} /> : <Palette size={12} />}
                <input type="color" aria-label="自定义主题色" value={theme.primary.toLowerCase()} onChange={(event) => pickColor(event.target.value)} />
              </label>
            </div>
            <label className="ts-hex">
              <span>色值</span>
              <input
                value={hexDraft}
                spellCheck={false}
                maxLength={7}
                aria-label="主题色色值"
                onChange={(event) => setHexDraft(event.target.value)}
                onBlur={() => { if (normalizeHex(hexDraft)) pickColor(hexDraft); else setHexDraft(theme.primary); }}
                onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); }}
              />
              <span className="ts-hex-chip" style={{ background: theme.highlight }} title="自动配出的浅色（高亮、底色）" />
            </label>
            <p className="ts-hint">标题、编号、竖线、链接都用这个颜色；浅色底和加粗底色会自动配。</p>
          </>
        ))}

        {section('layout', '版式与密度', (
          <>
            <div className="ts-layouts" role="radiogroup" aria-label="版式">
              {Object.values(LAYOUT_STYLES).map((item) => (
                <button key={item.id} type="button" role="radio" aria-checked={layout.id === item.id} className="ts-chip" onClick={() => props.onLayout(item)}>{item.name}</button>
              ))}
            </div>
            <p className="ts-hint">换版式会把字体间距和组件外观恢复成这个版式的默认值。</p>
            <span className="wb-eyebrow" style={{ marginTop: 12 }}>排版密度</span>
            <Segmented label="排版密度" value={props.density} options={DENSITIES} onChange={props.onDensity} />
            <span className="wb-eyebrow" style={{ marginTop: 12 }}>图片样式</span>
            <select className="ts-select" aria-label="图片样式" value={props.imageStyle.id} onChange={(event) => props.onImageStyle(IMAGE_STYLES[event.target.value])}>
              {Object.values(IMAGE_STYLES).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </>
        ))}

        {section('type', '字体与间距', <TypographySettings value={props.typography} onChange={props.onTypography} />)}

        {section('emphasis', '文字强调', (
          <EmphasisSettings value={props.emphasis} themeColor={theme.emphasis || theme.highlight} onChange={props.onEmphasis} />
        ))}

        {section('component', '组件外观', (
          <ComponentStyleSettings
            value={props.componentStyle}
            themeColor={theme.primary}
            onChange={props.onComponentStyle}
            linkFootnotes={{ value: props.linkFootnotes, onChange: props.onLinkFootnotes }}
          />
        ))}
      </div>

      <footer className="ts-foot">
        {editing ? (
          <div className="ts-row">
            <button type="button" className="ts-btn is-primary" disabled={!editing.dirty} onClick={props.onSaveEditing}>
              {editing.dirty ? `保存到「${editing.name}」` : `「${editing.name}」已保存`}
            </button>
          </div>
        ) : null}
        <div className="ts-row">
          <input
            className="ts-name"
            value={name}
            maxLength={40}
            placeholder={editing ? '另存为新方案的名字' : '给这套样子起个名字'}
            aria-label="方案名字"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { props.onSaveAs(saveName); setName(''); } }}
          />
          <button type="button" className={`ts-btn${editing ? '' : ' is-primary'}`} onClick={() => { props.onSaveAs(saveName); setName(''); }}>
            {editing ? '另存为' : '存为我的方案'}
          </button>
        </div>
        <button type="button" className="ts-discard" disabled={!changed} onClick={props.onDiscard}>
          <RotateCcw size={12} />放弃这次的修改，回到打开前的样子
        </button>
      </footer>
    </aside>
  );
}
