/**
 * 元素微调（参考 Mars 的主题工坊）：在版式之上，单独改正文、标题、引用、链接、行内代码、表格的颜色和细节。
 *
 * 各个排版组件的样式按版式写死在组件里，所以这里不改组件，而是在预览渲染好之后，
 * 按组件类型找到对应的元素，把设置写进它们的内联样式。复制到公众号、导出图片、推送草稿
 * 都读预览里的 DOM，所以效果完全一致。
 *
 * 组件类型来自预览里每个组件前面的 <template data-el="类型">（导出时会被去掉）。
 */

export interface ElementStyleConfig {
  /** 纸色（整篇文章的底色） */
  paper?: string;
  /** 正文文字颜色（段落和列表） */
  bodyColor?: string;
  /** 正文字距，px */
  letterSpacing?: number;
  /** 正文对齐 */
  textAlign?: 'justify' | 'left';
  /** 段落首行缩进两个字 */
  textIndent?: boolean;
  /** 标题文字颜色（编号、色块上的字不变） */
  headingColor?: string;
  /** 引用文字颜色 */
  quoteColor?: string;
  /** 链接和脚注编号的颜色 */
  linkColor?: string;
  /** 行内代码 */
  codeColor?: string;
  codeBackground?: string;
  /** 表格 */
  tableHeadBackground?: string;
  tableHeadColor?: string;
  tableBorderColor?: string;
  /** 表格字号，px */
  tableFontSize?: number;
}

export const EMPTY_ELEMENT_STYLE: ElementStyleConfig = {};

const HEX = /^#[0-9A-F]{6}$/i;
const COLOR_KEYS = ['paper', 'bodyColor', 'headingColor', 'quoteColor', 'linkColor', 'codeColor', 'codeBackground', 'tableHeadBackground', 'tableHeadColor', 'tableBorderColor'] as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 只留下认识、合法的设置；没设的项不出现 */
export function normalizeElementStyle(value: unknown): ElementStyleConfig {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Record<string, unknown>;
  const result: ElementStyleConfig = {};
  for (const key of COLOR_KEYS) {
    const color = raw[key];
    if (typeof color === 'string' && HEX.test(color)) result[key] = color.toUpperCase();
  }
  if (typeof raw.letterSpacing === 'number' && Number.isFinite(raw.letterSpacing)) result.letterSpacing = clamp(Math.round(raw.letterSpacing * 10) / 10, 0, 4);
  if (raw.textAlign === 'justify' || raw.textAlign === 'left') result.textAlign = raw.textAlign;
  if (raw.textIndent === true) result.textIndent = true;
  if (typeof raw.tableFontSize === 'number' && Number.isFinite(raw.tableFontSize)) result.tableFontSize = clamp(Math.round(raw.tableFontSize), 11, 18);
  return result;
}

export function elementStyleKey(value: ElementStyleConfig | undefined): string {
  const normalized = normalizeElementStyle(value);
  return JSON.stringify(Object.keys(normalized).sort().map((key) => [key, normalized[key as keyof ElementStyleConfig]]));
}

export function hasElementStyle(value: ElementStyleConfig | undefined): boolean {
  return elementStyleKey(value) !== '[]';
}

/* ---------------- 颜色判断 ---------------- */

function parseColor(value: string): [number, number, number] | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** 黑白灰一类的「墨色」：标题、引用的正文字都是这种颜色；编号、强调色块不是 */
export function isInkColor(value: string): boolean {
  const rgb = parseColor(value);
  if (!rgb) return false;
  // 用色度（最大和最小通道之差）判断：深灰蓝 #111827 也算墨色，翠绿、橙红这种强调色不算
  const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255;
  return chroma < 0.2;
}

const hasOwnBackground = (style: CSSStyleDeclaration) => {
  const background = (style.backgroundColor || style.backgroundImage || style.background || '').trim();
  return background !== '' && background !== 'transparent' && background !== 'none' && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(background);
};

/* ---------------- 套用到预览 ---------------- */

/** 组件类型 → 「自己调」里的分组；点预览里的元素时跳过去 */
export type StudioSectionId = 'global' | 'body' | 'heading' | 'emphasis' | 'quote' | 'card' | 'codeBlock' | 'code' | 'link' | 'table' | 'image';

const COMPONENT_SECTION: Record<string, StudioSectionId> = {
  title: 'heading',
  subtitle: 'heading',
  heading3: 'heading',
  heading4: 'heading',
  paragraph: 'body',
  list: 'body',
  quote: 'quote',
  divider: 'global',
  image: 'image',
  code_block: 'codeBlock',
  table: 'table',
  footnotes: 'link',
};

export const SECTION_TITLES: Record<StudioSectionId, string> = {
  global: '全局',
  body: '正文',
  heading: '标题',
  emphasis: '加粗强调',
  quote: '引用',
  card: '卡片与组件',
  codeBlock: '代码块',
  code: '行内代码',
  link: '链接与脚注',
  table: '表格',
  image: '图片',
};

/** 预览里某个元素属于哪个组件：往上找到文章根下面的那一层，再看它前面的 template 标记 */
export function componentOf(target: Element, root: Element): { type: string; el: Element } | null {
  let block: Element | null = target;
  while (block && block.parentElement !== root) block = block.parentElement;
  if (!block) return null;
  for (let prev = block.previousElementSibling; prev; prev = prev.previousElementSibling) {
    if (prev.tagName === 'TEMPLATE') {
      const type = prev.getAttribute('data-el');
      if (type) return { type, el: block };
    }
  }
  return null;
}

/**
 * 点到的东西该去「自己调」的哪一组，以及要框出来的元素。
 * 从最里层往外看：链接、行内代码、加粗、图片优先，然后才是它所在的组件。
 */
export function sectionAt(target: Element, root: Element): { section: StudioSectionId; el: Element } {
  const component = componentOf(target, root);
  const inCodeBlock = component?.type === 'code_block';
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    const tag = el.tagName.toLowerCase();
    if (!inCodeBlock && (tag === 'a' || tag === 'sup' || el.hasAttribute('data-footnote-ref'))) return { section: 'link', el };
    if (!inCodeBlock && tag === 'code') return { section: 'code', el };
    if (tag === 'strong') return { section: 'emphasis', el };
    if (tag === 'img') return { section: 'image', el };
    if (component && el === component.el) break;
  }
  if (!component) return { section: 'global', el: root };
  return { section: COMPONENT_SECTION[component.type] ?? 'card', el: component.el };
}

/** 文章根下的组件块，带上类型 */
function blocks(root: HTMLElement): Array<{ type: string; el: HTMLElement }> {
  const result: Array<{ type: string; el: HTMLElement }> = [];
  let type = '';
  for (const child of Array.from(root.children)) {
    if (child.tagName === 'TEMPLATE') { type = child.getAttribute('data-el') ?? type; continue; }
    if (type) result.push({ type, el: child as HTMLElement });
  }
  return result;
}

const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
/** 这一边有没有边线（简写的 border-bottom: 1px solid 也算） */
const hasBorder = (style: CSSStyleDeclaration, side: typeof SIDES[number]) => Boolean(
  style[`border${side}Width`] || style[`border${side}Style`] || style.getPropertyValue(`border-${side.toLowerCase()}`) || style.getPropertyValue('border'),
);
function recolorBorders(el: HTMLElement, color: string) {
  for (const side of SIDES) if (hasBorder(el.style, side)) el.style[`border${side}Color`] = color;
}

function each(root: Element, selector: string, run: (el: HTMLElement) => void) {
  if (root.matches(selector)) run(root as HTMLElement);
  Array.from(root.querySelectorAll<HTMLElement>(selector)).forEach(run);
}

/** 把块里「墨色、没有底色」的文字换成 color（编号、色块、强调色不动） */
function recolorInk(block: HTMLElement, color: string) {
  block.style.color = color;
  Array.from(block.querySelectorAll<HTMLElement>('*')).forEach((el) => {
    if (el.closest('strong, a, code, [data-footnote-ref]')) return;
    if (!el.style.color || !isInkColor(el.style.color) || hasOwnBackground(el.style)) return;
    el.style.color = color;
  });
}

/**
 * 把元素微调写进预览 DOM。预览每次渲染后调用；设置被清掉时预览会整体重建，
 * 所以这里只管「写上」，不用管「还原」。
 */
export function applyElementStyle(root: HTMLElement, config: ElementStyleConfig) {
  const cfg = normalizeElementStyle(config);
  if (!hasElementStyle(cfg)) return;
  for (const { type, el } of blocks(root)) {
    if (type === 'paragraph' || type === 'list') {
      each(el, 'p', (p) => {
        if (cfg.bodyColor) p.style.color = cfg.bodyColor;
        if (cfg.letterSpacing !== undefined) p.style.letterSpacing = `${cfg.letterSpacing}px`;
        if (cfg.textAlign) p.style.textAlign = cfg.textAlign;
        if (cfg.textIndent && type === 'paragraph') p.style.textIndent = '2em';
      });
    } else if (type === 'title' || type === 'subtitle' || type === 'heading3' || type === 'heading4') {
      if (cfg.headingColor) recolorInk(el, cfg.headingColor);
    } else if (type === 'quote') {
      if (cfg.quoteColor) recolorInk(el, cfg.quoteColor);
    } else if (type === 'table') {
      each(el, 'th', (th) => {
        if (cfg.tableHeadBackground) th.style.background = cfg.tableHeadBackground;
        if (cfg.tableHeadColor) th.style.color = cfg.tableHeadColor;
      });
      each(el, 'th, td', (cell) => {
        if (cfg.tableFontSize) cell.style.fontSize = `${cfg.tableFontSize}px`;
        if (cfg.tableBorderColor) recolorBorders(cell, cfg.tableBorderColor);
      });
      if (cfg.tableBorderColor) {
        each(el, 'table', (table) => recolorBorders(table, cfg.tableBorderColor!));
      }
    }
    if (type === 'code_block') continue;
    if (cfg.linkColor) {
      each(el, 'a, sup, [data-footnote-ref]', (link) => {
        link.style.color = cfg.linkColor!;
        if (hasBorder(link.style, 'Bottom')) link.style.borderBottomColor = cfg.linkColor!;
      });
    }
    if (cfg.codeColor || cfg.codeBackground) {
      each(el, 'code', (code) => {
        if (cfg.codeColor) code.style.color = cfg.codeColor;
        if (cfg.codeBackground) code.style.background = cfg.codeBackground;
      });
    }
  }
}
