/**
 * 从一篇公众号文章里读出它的排版，生成一份「我的方案」作为起点。
 *
 * 公众号正文的样式几乎都写在每个元素的 style 属性里（编辑器会丢掉 class），所以不需要真的排版，
 * 沿着祖先链合并内联样式、处理可继承属性，就能知道每段文字是用什么字号、行距、颜色画的。
 * 读的是数字和颜色，文章的文字和图片一样都不带过来。
 *
 * 读不出来的（标题是图片、装饰是 SVG 或背景图）保持当前方案的设置，并在 notes 里写明，
 * 免得用户以为是 bug。主题色只能从现有六套里选最接近的一套。
 */
import { THEMES, customThemeId } from '../../core/theme';
import type { CurrentStyleSelection } from '../../core/styleScheme';
import type { ComponentStyleConfig, QuoteStyleId, RadiusStyleId } from '../../core/componentStyle';
import type { EmphasisConfig } from '../../core/emphasis';
import type { TypographyConfig } from '../../core/typography';

export interface SniffResult {
  selection: CurrentStyleSelection;
  /** 读到了什么、什么沿用了原设置 */
  notes: string[];
  /** 读到的强调色（可能不在六套主题色里） */
  accent?: string;
  title: string;
}

type Decls = Record<string, string>;

const INHERITED = new Set(['font-size', 'line-height', 'color', 'font-family', 'letter-spacing', 'font-weight', 'text-align']);

export function parseStyle(style: string | null): Decls {
  const out: Decls = {};
  (style || '').split(';').forEach((part) => {
    const at = part.indexOf(':');
    if (at < 0) return;
    const key = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).replace(/!important/i, '').trim();
    if (key && value) out[key] = value;
  });
  return out;
}

/** 元素实际用的样式：自己的内联样式，加上从祖先继承来的可继承属性 */
function computed(element: Element, stop: Element): Decls {
  const own = parseStyle(element.getAttribute('style'));
  const result: Decls = { ...own };
  let parent = element.parentElement;
  while (parent && parent !== stop.parentElement) {
    const decls = parseStyle(parent.getAttribute('style'));
    for (const key of INHERITED) if (!(key in result) && key in decls) result[key] = decls[key];
    parent = parent.parentElement;
  }
  return result;
}

/* ---------------- 数值与颜色 ---------------- */

export function toPx(value: string | undefined, fontSize = 16): number | undefined {
  if (!value) return undefined;
  const match = /^(-?[\d.]+)(px|em|rem|pt|%)?$/.exec(value.trim());
  if (!match) return undefined;
  const number = Number(match[1]);
  switch (match[2]) {
    case 'em': return number * fontSize;
    case 'rem': return number * 16;
    case 'pt': return number * (4 / 3);
    case '%': return (number / 100) * fontSize;
    default: return number;
  }
}

/** 行距统一成倍数 */
export function lineHeightRatio(value: string | undefined, fontSize: number): number | undefined {
  if (!value) return undefined;
  if (/^[\d.]+$/.test(value.trim())) return Number(value);
  const px = toPx(value, fontSize);
  return px && fontSize ? px / fontSize : undefined;
}

export function parseColor(value: string | undefined): [number, number, number] | undefined {
  if (!value) return undefined;
  const text = value.trim().toLowerCase();
  const hex = /^#([\da-f]{3}|[\da-f]{6})\b/.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/.exec(text);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) < 0.2) return undefined;
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return undefined;
}

export const toHex = ([r, g, b]: [number, number, number]) =>
  `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

function hsv([r, g, b]: [number, number, number]) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const delta = max - min;
  let hue = 0;
  if (delta) {
    if (max === r / 255) hue = ((g - b) / 255 / delta) % 6;
    else if (max === g / 255) hue = (b - r) / 255 / delta + 2;
    else hue = (r - g) / 255 / delta + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { hue, saturation: max ? delta / max : 0, value: max };
}

/** 有颜色感的颜色（不是黑白灰，也不是浅到看不见的底色） */
const isAccentLike = (rgb: [number, number, number]) => {
  const { saturation, value } = hsv(rgb);
  return saturation > 0.35 && value > 0.3;
};

/** 六套主题色里色相最接近的一套 */
export function nearestThemeId(rgb: [number, number, number]): string {
  const target = hsv(rgb).hue;
  let best = 'emerald';
  let bestDistance = Infinity;
  for (const theme of Object.values(THEMES)) {
    const color = parseColor(theme.primary);
    if (!color) continue;
    const diff = Math.abs(hsv(color).hue - target);
    const distance = Math.min(diff, 360 - diff);
    if (distance < bestDistance) { bestDistance = distance; best = theme.id; }
  }
  return best;
}

/**
 * 文章强调色对应的主题色：和某套预设几乎一样就用预设，否则直接用这个颜色（自定义主题色），
 * 扒出来的方案颜色和原文一致。
 */
export function themeIdForColor(hex: string): string {
  const rgb = parseColor(hex);
  if (!rgb) return customThemeId(hex);
  for (const theme of Object.values(THEMES)) {
    const preset = parseColor(theme.primary);
    if (preset && Math.hypot(preset[0] - rgb[0], preset[1] - rgb[1], preset[2] - rgb[2]) <= 24) return theme.id;
  }
  return customThemeId(hex);
}

/** 出现次数（按文字量加权）最多的值 */
function mode<T>(entries: Array<[T, number]>): T | undefined {
  const totals = new Map<T, number>();
  entries.forEach(([value, weight]) => totals.set(value, (totals.get(value) ?? 0) + weight));
  let best: T | undefined;
  let bestWeight = 0;
  totals.forEach((weight, value) => { if (weight > bestWeight) { best = value; bestWeight = weight; } });
  return best;
}

const round = (value: number, step: number) => Math.round(value / step) * step;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function radiusId(px: number): RadiusStyleId {
  if (px <= 1) return 'square';
  if (px <= 5) return 'subtle';
  if (px <= 10) return 'rounded';
  if (px <= 16) return 'soft';
  return 'large';
}

/* ---------------- 主流程 ---------------- */

export function sniffScheme(doc: Document, base: CurrentStyleSelection): SniffResult {
  const root = doc.querySelector('#js_content');
  if (!root) throw new Error('没有找到正文，读不出排版。确认这是一篇公众号图文的链接。');
  const title = (doc.querySelector('#activity-name')?.textContent || doc.title || '公众号文章').replace(/\s+/g, ' ').trim();
  const notes: string[] = [];

  // 正文段落：直接装着较长文字的 p / section
  const blocks = [...root.querySelectorAll('p, section')].filter((element) => {
    const text = (element.textContent || '').trim();
    if (text.length < 20) return false;
    // 只取最内层的文字块，外面包着的 section 不算
    return !Array.from(element.children).some((child) => (child.textContent || '').trim().length >= text.length * 0.8 && /^(P|SECTION)$/.test(child.tagName));
  });
  if (!blocks.length) throw new Error('正文里没有足够的文字段落，读不出排版（可能是纯图片文章）。');

  const sizes: Array<[number, number]> = [];
  const ratios: Array<[number, number]> = [];
  const spacings: Array<[number, number]> = [];
  const serif: Array<[boolean, number]> = [];
  blocks.forEach((block) => {
    const weight = (block.textContent || '').trim().length;
    // 字号常常写在里面的 span 上
    const inner = block.querySelector('span[style*="font-size"]') ?? block;
    const style = { ...computed(block, root), ...parseStyle(inner.getAttribute('style')) };
    const size = toPx(style['font-size']);
    if (size && size >= 12 && size <= 22) sizes.push([round(size, 1), weight]);
    const ratio = lineHeightRatio(style['line-height'], size ?? 16);
    if (ratio && ratio >= 1.2 && ratio <= 3) ratios.push([round(ratio, 0.05), weight]);
    const own = parseStyle(block.getAttribute('style'));
    const margin = toPx(own['margin-bottom'], size ?? 16) ?? toPx(own['margin-top'], size ?? 16)
      ?? toPx((own.margin || '').split(/\s+/)[2] ?? (own.margin || '').split(/\s+/)[0], size ?? 16);
    if (margin !== undefined && margin >= 0 && margin <= 40) spacings.push([round(margin, 2), weight]);
    if (style['font-family']) serif.push([/serif|song|宋|明朝|kai|楷/i.test(style['font-family']) && !/sans-serif/i.test(style['font-family']), weight]);
  });

  const typography: TypographyConfig = { ...base.typography };
  const size = mode(sizes);
  if (size) { typography.bodySize = clamp(size, 13, 18); notes.push(`正文字号 ${size}px`); } else notes.push('正文字号没写明，沿用当前设置');
  const ratio = mode(ratios);
  if (ratio) { typography.lineHeight = clamp(Number(ratio.toFixed(2)), 1.6, 2.3); notes.push(`行距 ${ratio.toFixed(2)} 倍`); } else notes.push('行距没写明，沿用当前设置');
  const spacing = mode(spacings);
  if (spacing !== undefined) { typography.paragraphSpacing = clamp(spacing, 8, 28); notes.push(`段落间距 ${spacing}px`); }
  if (mode(serif)) { typography.fontFamilyId = 'reading-serif'; notes.push('正文用的是衬线（宋体类）字体'); }
  const rootStyle = parseStyle(root.getAttribute('style'));
  const firstSection = parseStyle(Array.from(root.children).find((child) => child.tagName === 'SECTION')?.getAttribute('style') ?? null);
  const paddingX = toPx(firstSection['padding-left']) ?? toPx(rootStyle['padding-left']);
  if (paddingX !== undefined && paddingX >= 8) { typography.contentPaddingX = clamp(round(paddingX, 2), 12, 32); notes.push(`页面边距 ${paddingX}px`); }

  // 强调色：标题、加粗、色块、边线里有颜色感的颜色，按出现次数取最多的
  const accents: Array<[string, number]> = [];
  root.querySelectorAll('*').forEach((element) => {
    const style = parseStyle(element.getAttribute('style'));
    const weight = /^H[1-6]$/.test(element.tagName) || style['font-weight'] === 'bold' || Number(style['font-weight']) >= 600 ? 3 : 1;
    for (const key of ['color', 'background-color', 'border-left-color', 'border-bottom-color', 'border-color']) {
      const color = parseColor(style[key]);
      if (color && isAccentLike(color)) accents.push([toHex(color), weight]);
    }
    const border = /(?:solid|dashed|dotted)\s+(#[\da-f]{3,6}|rgba?\([^)]*\))/i.exec(style['border-left'] || style['border-bottom'] || style.border || '');
    const borderColor = parseColor(border?.[1]);
    if (borderColor && isAccentLike(borderColor)) accents.push([toHex(borderColor), weight]);
  });
  const accent = mode(accents);
  let themeId = base.themeId;
  if (accent) {
    themeId = themeIdForColor(accent);
    const preset = THEMES[themeId];
    notes.push(preset ? `强调色 ${accent}，就是「${preset.name}」主题色` : `强调色 ${accent}，主题色直接用这个颜色`);
  } else notes.push('没找到明显的强调色，沿用当前主题色');

  // 加粗的样子
  const emphasis: EmphasisConfig = { ...base.emphasis };
  const strongs = [...root.querySelectorAll('strong, b')].map((element) => parseStyle(element.getAttribute('style')));
  const strongBackground = mode(strongs.map((style) => [parseColor(style['background-color'] || style.background), 1] as [ReturnType<typeof parseColor>, number]).filter(([color]) => color).map(([color]) => [toHex(color!), 1] as [string, number]));
  if (strongBackground) {
    emphasis.styleId = 'soft-fill';
    emphasis.color = strongBackground;
    notes.push(`加粗文字带底色 ${strongBackground}`);
  } else if (strongs.some((style) => /underline/.test(style['text-decoration'] || '') || style['border-bottom'])) {
    emphasis.styleId = 'underline';
    notes.push('加粗文字带下划线');
  } else if (strongs.length) {
    emphasis.styleId = 'plain-bold';
    notes.push('加粗文字只加粗，不加底色');
  }

  // 引用和卡片的样子
  const componentStyle: ComponentStyleConfig = { ...base.componentStyle };
  const quotes = [...root.querySelectorAll('blockquote, section')].map((element) => parseStyle(element.getAttribute('style')))
    .filter((style) => style['border-left'] || style['border-left-width'] || (style['background-color'] && (style.padding || style['padding-left'])));
  const quoteStyle = mode(quotes.map((style) => [(style['border-left'] || style['border-left-width'] ? 'accent-line' : 'soft-card') as QuoteStyleId, 1] as [QuoteStyleId, number]));
  if (quoteStyle) {
    componentStyle.quoteStyle = quoteStyle;
    notes.push(quoteStyle === 'accent-line' ? '引用用的是左侧竖线' : '引用用的是浅色底卡片');
  }
  const radii = [...root.querySelectorAll('section, blockquote, img')].map((element) => toPx(parseStyle(element.getAttribute('style'))['border-radius']?.split(/\s+/)[0]))
    .filter((px): px is number => px !== undefined && px >= 0 && px < 100);
  const radius = mode(radii.map((px) => [radiusId(px), 1] as [RadiusStyleId, number]));
  if (radius) { componentStyle.componentRadius = radius; componentStyle.imageRadius = radius; notes.push(`圆角：${{ square: '直角', subtle: '轻微', rounded: '圆润', soft: '柔和', large: '大圆角', 'follow-layout': '跟随版式' }[radius]}`); }

  // 深色纸底
  const paper = parseColor(rootStyle['background-color'] || firstSection['background-color']);
  let layoutId = base.layoutId;
  if (paper && hsv(paper).value < 0.3) { layoutId = 'dark'; notes.push('深色纸底，版式换成暗黑风'); }

  notes.push('标题如果是图片、装饰是 SVG 或背景图，这些读不出来，保留当前版式的样子');

  return {
    title,
    accent,
    notes,
    selection: { ...base, themeId, layoutId, typography, emphasis, componentStyle },
  };
}
