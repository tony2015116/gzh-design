/**
 * 每篇文章自己的排版：主题色、版式、排版、组件、单个元素的样式，加上行距密度和链接转脚注。
 *
 * 存的是一份完整的样子，不是方案名：之后改了「我的方案」，用过它的文章不会跟着变。
 * 主题色是自定义颜色时，颜色值就写在 id 里（custom-XXXXXX），删掉色板上的那个颜色也不影响。
 */
import { DEFAULT_DENSITY, DENSITY_IDS } from '../../core/density';
import type { DensityId } from '../../core/density';
import { LAYOUT_STYLES } from '../../core/style';
import { normalizeStyleSelection } from '../../core/styleScheme';
import type { CurrentStyleSelection } from '../../core/styleScheme';
import { getTheme } from '../../core/theme';

export interface ArticleStyle {
  selection: CurrentStyleSelection;
  density: DensityId;
  linkFootnotes: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 读存下来的排版；坏数据返回 null（当作这篇还没定排版） */
export function normalizeArticleStyle(value: unknown): ArticleStyle | null {
  if (!isRecord(value)) return null;
  const selection = normalizeStyleSelection(value.selection);
  if (!selection) return null;
  const density = DENSITY_IDS.includes(value.density as DensityId) ? value.density as DensityId : DEFAULT_DENSITY;
  const linkFootnotes = typeof value.linkFootnotes === 'boolean' ? value.linkFootnotes : true;
  return { selection, density, linkFootnotes };
}

/** 用来比较两份排版是不是一样（先整理成同一种写法再比） */
export function articleStyleKey(style: ArticleStyle | null | undefined): string {
  const normalized = normalizeArticleStyle(style);
  return normalized ? JSON.stringify(normalized) : '';
}

/** 给人看的名字：「文艺清新 · 翠绿」 */
export function articleStyleLabel(style: ArticleStyle | null | undefined): string {
  const normalized = normalizeArticleStyle(style);
  if (!normalized) return '还没定排版';
  const layout = LAYOUT_STYLES[normalized.selection.layoutId]?.name ?? '默认版式';
  const theme = getTheme(normalized.selection.themeId);
  const color = theme ? theme.name.replace(/^自定义 /, '') : '';
  return color ? `${layout} · ${color}` : layout;
}

/** 主题主色，列表里画个小圆点用 */
export function articleStyleColor(style: ArticleStyle | null | undefined): string | undefined {
  const normalized = normalizeArticleStyle(style);
  return normalized ? getTheme(normalized.selection.themeId)?.primary : undefined;
}

const TIP_KEY = 'luobo_article_style_tip_v1';

/** 「现在每篇文章记住自己的排版」只提示一次 */
export function takeArticleStyleTip(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
  try {
    if (!storage || storage.getItem(TIP_KEY)) return false;
    storage.setItem(TIP_KEY, '1');
    return true;
  } catch {
    return false;
  }
}
