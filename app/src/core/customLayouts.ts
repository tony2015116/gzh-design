/**
 * 我的版式：在内置版式上改出来、另存一份的「不带颜色的整套样子」。
 *
 * 存什么：
 * - 底子（基于哪个内置版式）
 * - 排版（字体、字号、行距、段距、左右留白）、组件、图片样式、强调样式（只存样式，不存颜色）
 * - 「自己调」里不带颜色的项：字距、对齐、首行缩进、表格字号
 *
 * 不存颜色：颜色跟着主题色走，换颜色点照样能配。这是它和「我的方案」的区别（方案连颜色一起存）。
 *
 * 内置版式不能删，只能隐藏（可以恢复）；我的版式可以改名、更新、删除。
 * 用过它的文章不受影响：每篇文章存的是完整排版（见 features/library/articleStyle.ts）。
 */
import { DEFAULT_COMPONENT_STYLE_CONFIG, normalizeComponentStyleConfig, type ComponentStyleConfig } from './componentStyle';
import { normalizeElementStyle, type ElementStyleConfig } from './elementStyle';
import { normalizeEmphasisConfig, type EmphasisConfig } from './emphasis';
import { IMAGE_STYLES, LAYOUT_STYLES } from './style';
import type { CurrentStyleSelection } from './styleScheme';
import { normalizeTypographyConfig, type TypographyConfig } from './typography';

export interface CustomLayout {
  id: string;
  name: string;
  /** 基于哪个内置版式 */
  baseLayoutId: string;
  imageStyleId: string;
  /** 只用 styleId；颜色跟着主题色 */
  emphasisStyleId: EmphasisConfig['styleId'];
  typography: TypographyConfig;
  componentStyle: ComponentStyleConfig;
  /** 只有不带颜色的项 */
  elementStyle: ElementStyleConfig;
  updatedAt: string;
}

export const CUSTOM_LAYOUTS_KEY = 'luobo_custom_layouts_v1';
export const HIDDEN_LAYOUTS_KEY = 'luobo_hidden_layouts_v1';
export const MAX_CUSTOM_LAYOUTS = 30;
export const MAX_LAYOUT_NAME = 20;

/** 「自己调」里不带颜色、算版式的项 */
const SHAPE_KEYS = ['letterSpacing', 'textAlign', 'textIndent', 'tableFontSize'] as const;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** 只留不带颜色的元素微调 */
export function shapeOnly(style: ElementStyleConfig | undefined): ElementStyleConfig {
  const normalized = normalizeElementStyle(style);
  const out: ElementStyleConfig = {};
  for (const key of SHAPE_KEYS) if (normalized[key] !== undefined) (out as Record<string, unknown>)[key] = normalized[key];
  return out;
}

/** 只留带颜色的元素微调（换版式时颜色不动） */
export function colorsOnly(style: ElementStyleConfig | undefined): ElementStyleConfig {
  const normalized = normalizeElementStyle(style);
  for (const key of SHAPE_KEYS) delete (normalized as Record<string, unknown>)[key];
  return normalized;
}

export function cleanLayoutName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_LAYOUT_NAME);
}

export function normalizeCustomLayout(value: unknown): CustomLayout | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : '';
  const name = typeof raw.name === 'string' ? cleanLayoutName(raw.name) : '';
  const baseLayoutId = typeof raw.baseLayoutId === 'string' && LAYOUT_STYLES[raw.baseLayoutId] ? raw.baseLayoutId : '';
  if (!id || !name || !baseLayoutId) return null;
  return {
    id,
    name,
    baseLayoutId,
    imageStyleId: typeof raw.imageStyleId === 'string' && IMAGE_STYLES[raw.imageStyleId] ? raw.imageStyleId : 'default',
    emphasisStyleId: normalizeEmphasisConfig({ styleId: raw.emphasisStyleId as EmphasisConfig['styleId'] }).styleId,
    typography: normalizeTypographyConfig(raw.typography as Partial<TypographyConfig>, baseLayoutId),
    componentStyle: normalizeComponentStyleConfig(raw.componentStyle as Partial<ComponentStyleConfig>),
    elementStyle: shapeOnly(raw.elementStyle as ElementStyleConfig),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export function loadCustomLayouts(store: Store | null = defaultStore()): CustomLayout[] {
  try {
    const list = JSON.parse(store?.getItem(CUSTOM_LAYOUTS_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.map(normalizeCustomLayout).filter((item): item is CustomLayout => {
      if (!item || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).slice(0, MAX_CUSTOM_LAYOUTS);
  } catch {
    return [];
  }
}

export function saveCustomLayouts(list: CustomLayout[], store: Store | null = defaultStore()) {
  try { store?.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(list.slice(0, MAX_CUSTOM_LAYOUTS))); } catch { /* 存不下就只在本次生效 */ }
}

/** 把现在的样子存成一个版式（不带颜色） */
export function layoutFromSelection(selection: CurrentStyleSelection, name: string, id = `mylayout-${Date.now().toString(36)}`, now = new Date()): CustomLayout {
  const baseLayoutId = LAYOUT_STYLES[selection.layoutId] ? selection.layoutId : 'minimalist';
  return {
    id,
    name: cleanLayoutName(name) || '我的版式',
    baseLayoutId,
    imageStyleId: IMAGE_STYLES[selection.imageStyleId] ? selection.imageStyleId : 'default',
    emphasisStyleId: selection.emphasis.styleId,
    typography: { ...selection.typography },
    componentStyle: { ...(selection.componentStyle ?? DEFAULT_COMPONENT_STYLE_CONFIG) },
    elementStyle: shapeOnly(selection.elementStyle),
    updatedAt: now.toISOString(),
  };
}

/** 换成某个版式：样子换成版式里的，颜色（主题色、强调色、自己调的颜色）保持现在的 */
export function applyLayout(selection: CurrentStyleSelection, layout: CustomLayout): CurrentStyleSelection {
  return {
    ...selection,
    layoutId: layout.baseLayoutId,
    imageStyleId: layout.imageStyleId,
    emphasis: { ...selection.emphasis, styleId: layout.emphasisStyleId },
    typography: { ...layout.typography },
    componentStyle: { ...layout.componentStyle },
    elementStyle: { ...colorsOnly(selection.elementStyle), ...layout.elementStyle },
  };
}

const shapeKey = (value: Omit<CustomLayout, 'id' | 'name' | 'updatedAt'>) => JSON.stringify([
  value.baseLayoutId, value.imageStyleId, value.emphasisStyleId,
  normalizeTypographyConfig(value.typography, value.baseLayoutId),
  normalizeComponentStyleConfig(value.componentStyle),
  shapeOnly(value.elementStyle),
]);

/** 现在的样子正好是哪个「我的版式」（不看颜色）；都不是返回 null */
export function matchCustomLayout(selection: CurrentStyleSelection, layouts: CustomLayout[]): CustomLayout | null {
  const current = shapeKey(layoutFromSelection(selection, 'x', 'x'));
  return layouts.find((layout) => shapeKey(layout) === current) ?? null;
}

/* ---------------- 隐藏内置版式 ---------------- */

export function loadHiddenLayouts(store: Store | null = defaultStore()): string[] {
  try {
    const list = JSON.parse(store?.getItem(HIDDEN_LAYOUTS_KEY) || '[]');
    return Array.isArray(list) ? [...new Set(list.filter((id): id is string => typeof id === 'string' && Boolean(LAYOUT_STYLES[id])))] : [];
  } catch {
    return [];
  }
}

export function saveHiddenLayouts(ids: string[], store: Store | null = defaultStore()) {
  try { store?.setItem(HIDDEN_LAYOUTS_KEY, JSON.stringify([...new Set(ids)])); } catch { /* 存不下就只在本次生效 */ }
}

/** 能不能再藏一个：至少留一个内置版式 */
export function canHideLayout(id: string, hidden: string[]): boolean {
  const visible = Object.keys(LAYOUT_STYLES).filter((layoutId) => !hidden.includes(layoutId));
  return visible.includes(id) && visible.length > 1;
}
