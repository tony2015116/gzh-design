/**
 * 「自己调」里的全部设置项（参考 Mars 的 themeFields）：每项属于一个分组，知道怎么从当前样式里读、怎么写回去。
 * 面板据此画控件、算「改了几项」、单项还原、搜索。
 */
import { DENSITIES, type DensityId } from '../../core/density';
import { EMPHASIS_STYLES, type EmphasisStyleId } from '../../core/emphasis';
import {
  BORDER_STYLE_OPTIONS,
  CARD_STYLE_OPTIONS,
  CODE_STYLE_OPTIONS,
  DEFAULT_COMPONENT_STYLE_CONFIG,
  QUOTE_STYLE_OPTIONS,
  RADIUS_STYLE_OPTIONS,
  SHADOW_STYLE_OPTIONS,
  type ComponentStyleConfig,
} from '../../core/componentStyle';
import { normalizeElementStyle, type ElementStyleConfig, type StudioSectionId } from '../../core/elementStyle';
import type { CurrentStyleSelection } from '../../core/styleScheme';
import { getTheme } from '../../core/theme';
import { FONT_FAMILIES, createTypographyConfigForLayout, type FontFamilyId, type HeadingWeight, type TypographyConfig } from '../../core/typography';
import { IMAGE_STYLES, LAYOUT_STYLES } from '../../core/style';

/** 面板编辑的整体：样式组合 + 密度 + 外链开关（后两项不进方案，但也在面板里调） */
export interface StudioValue {
  selection: CurrentStyleSelection;
  density: DensityId;
  linkFootnotes: boolean;
}

export type Control =
  | { kind: 'theme' }
  | { kind: 'layout' }
  | { kind: 'color'; optional?: boolean; placeholder?: string }
  | { kind: 'range'; min: number; max: number; step: number; unit: string; optional?: boolean; placeholder?: string }
  | { kind: 'choice'; options: Array<{ id: string; name: string }> }
  | { kind: 'select'; options: Array<{ id: string; name: string }> }
  | { kind: 'toggle' };

export interface StudioField {
  id: string;
  section: StudioSectionId;
  label: string;
  hint?: string;
  control: Control;
  get: (value: StudioValue) => unknown;
  set: (value: StudioValue, next: unknown) => StudioValue;
}

export interface StudioSection {
  id: StudioSectionId;
  title: string;
  hint: string;
}

export const STUDIO_SECTIONS: StudioSection[] = [
  { id: 'global', title: '全局', hint: '主题色、版式、密度、字体和纸色，影响整篇' },
  { id: 'body', title: '正文', hint: '段落和列表的字号、行距、颜色' },
  { id: 'heading', title: '标题', hint: '读者最先看见的就是它的样子' },
  { id: 'emphasis', title: '加粗强调', hint: '**两个星号** 包住的字' },
  { id: 'quote', title: '引用', hint: '> 开头的段落' },
  { id: 'card', title: '卡片与组件', hint: '提示卡片、总结卡片、封面这些排版组件' },
  { id: 'codeBlock', title: '代码块', hint: '``` 围起来的代码' },
  { id: 'code', title: '行内代码', hint: '`反引号` 包住的字' },
  { id: 'link', title: '链接与脚注', hint: '公众号里外链点不开，可以转成文末注释' },
  { id: 'table', title: '表格', hint: '' },
  { id: 'image', title: '图片', hint: '' },
];

/* ---------------- 读写小工具 ---------------- */

const withSelection = (value: StudioValue, patch: Partial<CurrentStyleSelection>): StudioValue => ({
  ...value,
  selection: { ...value.selection, ...patch },
});
const typography = <K extends keyof TypographyConfig>(key: K) => ({
  get: (value: StudioValue) => value.selection.typography[key],
  set: (value: StudioValue, next: unknown) => withSelection(value, { typography: { ...value.selection.typography, [key]: next } }),
});
const component = <K extends keyof ComponentStyleConfig>(key: K) => ({
  get: (value: StudioValue) => value.selection.componentStyle[key],
  set: (value: StudioValue, next: unknown) => withSelection(value, { componentStyle: { ...value.selection.componentStyle, [key]: next } }),
});
const element = <K extends keyof ElementStyleConfig>(key: K) => ({
  get: (value: StudioValue) => value.selection.elementStyle?.[key],
  set: (value: StudioValue, next: unknown) => {
    const merged: Record<string, unknown> = { ...value.selection.elementStyle, [key]: next };
    if (next === undefined || next === '' || next === false) delete merged[key];
    return withSelection(value, { elementStyle: normalizeElementStyle(merged) });
  },
});

const color = (placeholder = '跟随版式'): Control => ({ kind: 'color', optional: true, placeholder });

/* ---------------- 全部设置项 ---------------- */

export const STUDIO_FIELDS: StudioField[] = [
  // 全局
  {
    id: 'theme', section: 'global', label: '主题色', hint: '标题装饰、编号、竖线、链接都用它；浅色底会自动配', control: { kind: 'theme' },
    get: (value) => value.selection.themeId,
    set: (value, next) => {
      const theme = getTheme(String(next));
      if (!theme) return value;
      return withSelection(value, { themeId: theme.id, emphasis: { ...value.selection.emphasis, color: (theme.emphasis || theme.highlight).toUpperCase() } });
    },
  },
  {
    id: 'layout', section: 'global', label: '版式', hint: '换版式会把字号间距和组件外观恢复成这个版式的默认值', control: { kind: 'layout' },
    get: (value) => value.selection.layoutId,
    set: (value, next) => {
      const layoutId = String(next);
      if (!LAYOUT_STYLES[layoutId] || layoutId === value.selection.layoutId) return value;
      return withSelection(value, { layoutId, typography: createTypographyConfigForLayout(layoutId), componentStyle: { ...DEFAULT_COMPONENT_STYLE_CONFIG } });
    },
  },
  {
    id: 'density', section: 'global', label: '排版密度', hint: '在下面的字号、行距、段距上整体缩放', control: { kind: 'choice', options: DENSITIES },
    get: (value) => value.density,
    set: (value, next) => ({ ...value, density: next as DensityId }),
  },
  { id: 'font', section: 'global', label: '正文字体', control: { kind: 'select', options: FONT_FAMILIES }, ...typography('fontFamilyId'), set: (value, next) => typography('fontFamilyId').set(value, next as FontFamilyId) },
  { id: 'paper', section: 'global', label: '纸色', hint: '整篇文章的底色；公众号里深色底请谨慎使用', control: color('白色'), ...element('paper') },

  // 正文
  { id: 'bodySize', section: 'body', label: '字号', control: { kind: 'range', min: 13, max: 18, step: 1, unit: 'px' }, ...typography('bodySize') },
  { id: 'lineHeight', section: 'body', label: '行距', control: { kind: 'range', min: 1.5, max: 2.4, step: 0.05, unit: '' }, ...typography('lineHeight') },
  { id: 'paragraphSpacing', section: 'body', label: '段间距', control: { kind: 'range', min: 4, max: 36, step: 2, unit: 'px' }, ...typography('paragraphSpacing') },
  { id: 'padding', section: 'body', label: '页面边距', hint: '文章左右留白', control: { kind: 'range', min: 8, max: 36, step: 2, unit: 'px' }, ...typography('contentPaddingX') },
  { id: 'bodyColor', section: 'body', label: '文字颜色', control: color(), ...element('bodyColor') },
  { id: 'letterSpacing', section: 'body', label: '字距', hint: '中文比西文更吃得下一点余量', control: { kind: 'range', min: 0, max: 3, step: 0.1, unit: 'px', optional: true, placeholder: '跟随版式' }, ...element('letterSpacing') },
  {
    id: 'textAlign', section: 'body', label: '对齐', control: { kind: 'choice', options: [{ id: '', name: '跟随版式' }, { id: 'justify', name: '两端对齐' }, { id: 'left', name: '左对齐' }] },
    get: (value) => value.selection.elementStyle?.textAlign ?? '',
    set: (value, next) => element('textAlign').set(value, next || undefined),
  },
  { id: 'textIndent', section: 'body', label: '首行缩进', hint: '每段空两个字，中文书的排法', control: { kind: 'toggle' }, ...element('textIndent'), get: (value) => Boolean(value.selection.elementStyle?.textIndent) },

  // 标题
  {
    id: 'headingWeight', section: 'heading', label: '字重',
    control: { kind: 'choice', options: [{ id: 'follow-layout', name: '跟随' }, { id: '500', name: '中等' }, { id: '600', name: '半粗' }, { id: '700', name: '粗' }, { id: '800', name: '特粗' }, { id: '900', name: '黑' }] },
    get: (value) => String(value.selection.typography.headingWeight),
    set: (value, next) => typography('headingWeight').set(value, (next === 'follow-layout' ? 'follow-layout' : Number(next)) as HeadingWeight),
  },
  { id: 'headingColor', section: 'heading', label: '文字颜色', hint: '只改标题文字，编号和色块仍用主题色', control: color(), ...element('headingColor') },

  // 加粗强调
  {
    id: 'emphasisStyle', section: 'emphasis', label: '样式', control: { kind: 'select', options: EMPHASIS_STYLES },
    get: (value) => value.selection.emphasis.styleId,
    set: (value, next) => withSelection(value, { emphasis: { ...value.selection.emphasis, styleId: next as EmphasisStyleId } }),
  },
  {
    id: 'emphasisColor', section: 'emphasis', label: '强调底色', hint: '浅底、高光带、下划线用这个颜色', control: { kind: 'color' },
    get: (value) => value.selection.emphasis.color,
    set: (value, next) => withSelection(value, { emphasis: { ...value.selection.emphasis, color: String(next).toUpperCase() } }),
  },

  // 引用
  { id: 'quoteStyle', section: 'quote', label: '形状', control: { kind: 'select', options: QUOTE_STYLE_OPTIONS }, ...component('quoteStyle') },
  { id: 'quoteColor', section: 'quote', label: '文字颜色', control: color(), ...element('quoteColor') },

  // 卡片与组件
  { id: 'cardStyle', section: 'card', label: '提示卡片', control: { kind: 'select', options: CARD_STYLE_OPTIONS }, ...component('cardStyle') },
  { id: 'componentRadius', section: 'card', label: '圆角', control: { kind: 'select', options: RADIUS_STYLE_OPTIONS }, ...component('componentRadius') },
  { id: 'borderStyle', section: 'card', label: '边框', control: { kind: 'select', options: BORDER_STYLE_OPTIONS }, ...component('borderStyle') },
  { id: 'shadowStyle', section: 'card', label: '阴影', control: { kind: 'select', options: SHADOW_STYLE_OPTIONS }, ...component('shadowStyle') },

  // 代码
  { id: 'codeStyle', section: 'codeBlock', label: '样式', control: { kind: 'select', options: CODE_STYLE_OPTIONS }, ...component('codeStyle') },
  { id: 'codeColor', section: 'code', label: '文字颜色', control: color(), ...element('codeColor') },
  { id: 'codeBackground', section: 'code', label: '底色', control: color(), ...element('codeBackground') },

  // 链接
  { id: 'linkColor', section: 'link', label: '颜色', hint: '正文链接、脚注编号', control: color('跟主题色'), ...element('linkColor') },
  {
    id: 'linkFootnotes', section: 'link', label: '外链转脚注', hint: '正文里标上 [1]，地址统一列在文末；公众号文章链接保持可点', control: { kind: 'toggle' },
    get: (value) => value.linkFootnotes,
    set: (value, next) => ({ ...value, linkFootnotes: Boolean(next) }),
  },

  // 表格
  { id: 'tableHeadBackground', section: 'table', label: '表头底色', control: color(), ...element('tableHeadBackground') },
  { id: 'tableHeadColor', section: 'table', label: '表头文字', control: color(), ...element('tableHeadColor') },
  { id: 'tableBorderColor', section: 'table', label: '线色', control: color(), ...element('tableBorderColor') },
  { id: 'tableFontSize', section: 'table', label: '字号', control: { kind: 'range', min: 11, max: 18, step: 1, unit: 'px', optional: true, placeholder: '跟随版式' }, ...element('tableFontSize') },

  // 图片
  {
    id: 'imageStyle', section: 'image', label: '样式', control: { kind: 'select', options: Object.values(IMAGE_STYLES) },
    get: (value) => value.selection.imageStyleId,
    set: (value, next) => withSelection(value, { imageStyleId: String(next) }),
  },
  { id: 'imageRadius', section: 'image', label: '圆角', control: { kind: 'select', options: RADIUS_STYLE_OPTIONS }, ...component('imageRadius') },
];

const key = (value: unknown) => JSON.stringify(value ?? null);

/** 和打开时相比改过的项（按设置项 id）；每个分组改了几项 */
export function changedFields(value: StudioValue, origin: StudioValue) {
  const fields = new Set<string>();
  const counts = new Map<StudioSectionId, number>();
  for (const field of STUDIO_FIELDS) {
    if (key(field.get(value)) === key(field.get(origin))) continue;
    fields.add(field.id);
    counts.set(field.section, (counts.get(field.section) ?? 0) + 1);
  }
  return { fields, counts };
}

/** 搜索：分组名、设置项名、说明里有这几个字就算 */
export function matchField(field: StudioField, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const section = STUDIO_SECTIONS.find((item) => item.id === field.section);
  return [field.label, field.hint ?? '', section?.title ?? '', section?.hint ?? ''].some((text) => text.toLowerCase().includes(q));
}
