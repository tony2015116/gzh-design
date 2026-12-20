import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import { assignStableIds } from './blockIdentity';
import type { BlockComponent } from './types';
import type { Theme } from './theme';
import type { LayoutStyle } from './style';
import type { EmphasisConfig } from './emphasis';
import {sanitizeArticleHtml,safeImageUrl} from './safeHtml.ts';

const md = new MarkdownIt({
  html: true,
  breaks: true,
  linkify: true,
});
const renderInline = md.renderInline.bind(md);
const renderBlock = md.render.bind(md);
md.renderInline = (source, env) => sanitizeArticleHtml(renderInline(source, env));
md.render = (source, env) => sanitizeArticleHtml(renderBlock(source, env));

// CommonMark 的 flanking 规则以“空格分词”为前提：`**风景。**你好` 中闭合的 `**`
// 前面是标点、后面是汉字，会被判定为不能闭合，导致加粗失效。
// 这里把中文全角标点视为普通字符参与判断（与 markdown-it-cjk-friendly 思路一致）。
const isCjkPunct = (code: number) =>
  (code >= 0x3000 && code <= 0x303f) || // 。、「」《》【】等
  (code >= 0xff00 && code <= 0xffef) || // ，！？：；（）等全角字符
  (code >= 0x2018 && code <= 0x201f) || // “”‘’
  code === 0x2026 || code === 0x2014; // … —

const isCjk = (code: number) =>
  isCjkPunct(code) ||
  (code >= 0x3400 && code <= 0x4dbf) || // 扩展 A
  (code >= 0x4e00 && code <= 0x9fff) || // 常用汉字
  (code >= 0xf900 && code <= 0xfaff); // 兼容汉字

const { isWhiteSpace, isPunctChar, isMdAsciiPunct } = md.utils;
md.inline.State.prototype.scanDelims = function (start: number, canSplitWord: boolean) {
  const max = this.posMax;
  const marker = this.src.charCodeAt(start);
  const lastChar = start > 0 ? this.src.charCodeAt(start - 1) : 0x20;

  let pos = start;
  while (pos < max && this.src.charCodeAt(pos) === marker) pos++;
  const count = pos - start;
  const nextChar = pos < max ? this.src.charCodeAt(pos) : 0x20;

  const isLastPunctChar = !isCjkPunct(lastChar) &&
    (isMdAsciiPunct(lastChar) || isPunctChar(String.fromCharCode(lastChar)));
  const isNextPunctChar = !isCjkPunct(nextChar) &&
    (isMdAsciiPunct(nextChar) || isPunctChar(String.fromCharCode(nextChar)));
  const isLastWhiteSpace = isWhiteSpace(lastChar);
  const isNextWhiteSpace = isWhiteSpace(nextChar);

  // 挨着中文时，中文字符等同于“词边界”：`**提升了 12%**。`、`约**30%**的人` 这类以半角符号收尾的加粗才能闭合
  const leftFlanking = !isNextWhiteSpace && (!isNextPunctChar || isLastWhiteSpace || isLastPunctChar || isCjk(lastChar));
  const rightFlanking = !isLastWhiteSpace && (!isLastPunctChar || isNextWhiteSpace || isNextPunctChar || isCjk(nextChar));

  return {
    can_open: leftFlanking && (canSplitWord || !rightFlanking || isLastPunctChar),
    can_close: rightFlanking && (canSplitWord || !leftFlanking || isNextPunctChar),
    length: count,
  };
};

// override strong token to add WeChat inline styles based on layoutStyle
md.renderer.rules.strong_open = (_tokens, _idx, _options, env) => {
  const highlight = env.theme?.highlight || '#FDE68A';
  const emphasisColor = env.emphasis?.color || env.theme?.emphasis || highlight;
  const emphasisStyleId = env.emphasis?.styleId || 'follow-layout';
  const primary = env.theme?.primary || '#059669';
  const layoutStyleId = env.layoutStyle?.id || 'minimalist';

  if (emphasisStyleId === 'gradient') {
    return `<strong style="background: linear-gradient(120deg, ${emphasisColor} 0%, rgba(255,255,255,0) 100%); padding: 0 4px; border-radius: 2px; font-weight: 600; color: #111827;">`;
  }
  if (emphasisStyleId === 'soft-fill') {
    return `<strong style="background: ${emphasisColor}; padding: 1px 4px; border-radius: 3px; font-weight: 600; color: #111827;">`;
  }
  if (emphasisStyleId === 'light-band') {
    return `<strong style="background: linear-gradient(180deg, rgba(255,255,255,0) 52%, ${emphasisColor} 52%, ${emphasisColor} 92%, rgba(255,255,255,0) 92%); padding: 0 2px; font-weight: 600; color: #111827;">`;
  }
  if (emphasisStyleId === 'underline') {
    return `<strong style="border-bottom: 3px solid ${emphasisColor}; padding-bottom: 1px; font-weight: 700; color: #111827;">`;
  }
  if (emphasisStyleId === 'plain-bold') {
    return `<strong style="font-weight: 700; color: #111827;">`;
  }
  
  if (layoutStyleId === 'literary') {
    return `<strong style="border-bottom: 0.5px solid ${primary}; padding-bottom: 2px; font-weight: 400; color: #374151;">`;
  }
  if (layoutStyleId === 'tech') {
    return `<strong style="background: ${primary}; color: #FFF; padding: 2px 6px; border-radius: 2px; font-weight: 800; font-family: monospace;">`;
  }
  if (layoutStyleId === 'cute') {
    return `<strong style="background: ${highlight}; color: ${primary}; padding: 2px 10px; border-radius: 12px; font-weight: 800;">`;
  }
  if (layoutStyleId === 'classic') {
    return `<strong style="border-bottom: 3px double ${primary}; padding-bottom: 1px; font-weight: bold; color: #111827; font-family: 'Songti SC', 'SimSun', STSong, serif;">`;
  }
  if (layoutStyleId === 'magazine') {
    return `<strong style="font-weight: 600; color: #111827; border-bottom: 2px solid ${primary}; font-family: Georgia, 'Times New Roman', 'Songti SC', serif;">`;
  }
  if (layoutStyleId === 'dark') {
    return `<strong style="background: ${primary}; color: #FFF; padding: 2px 6px; border-radius: 4px; font-weight: 700;">`;
  }
  if (layoutStyleId === 'swiss') {
    return `<strong style="color: #141414; font-weight: 700; border-bottom: 1.5px solid ${primary}; padding-bottom: 1px;">`;
  }
  
  // Minimalist (default)
  return `<strong style="background: linear-gradient(120deg, ${emphasisColor} 0%, rgba(255,255,255,0) 100%); padding: 0 4px; border-radius: 2px; font-weight: 600; color: #111827;">`;
};
md.renderer.rules.strong_close = () => {
  return '</strong>';
};

md.renderer.rules.code_inline = (tokens, idx, _options, env) => {
  const primary = env.theme?.primary || '#059669';
  const content = tokens[idx].content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (env.layoutStyle?.id === 'dark') {
    return `<code style="background: #1E293B; color: #7DD3FC; padding: 2px 6px; border-radius: 4px; font-family: monospace; font-size: 13px; margin: 0 2px;">${content}</code>`;
  }
  if (env.layoutStyle?.id === 'swiss') {
    return `<code style="background: #F0EEE8; color: #141414; padding: 1px 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; margin: 0 2px;">${content}</code>`;
  }
  return `<code style="background: #efefef; color: ${primary}; padding: 2px 6px; border-radius: 4px; font-family: monospace; font-size: 13px; margin: 0 2px;">${content}</code>`;
};

/** 公众号正文里只有公众号文章链接能点开，其他链接转成文末注释时保留原样的判断 */
export function isWechatArticleLink(href: string): boolean {
  try {
    const url = new URL(href);
    return url.hostname === 'mp.weixin.qq.com';
  } catch {
    return false;
  }
}

/** 需要转成注释的外部链接：http(s)、不是公众号文章 */
export function isExternalLink(href: string): boolean {
  return /^https?:\/\//i.test(href) && !isWechatArticleLink(href);
}

function footnoteNumber(env: ParserEnv, href: string, text: string): number {
  const list = env.footnotes!.items;
  const existing = list.findIndex((item) => item.url === href);
  if (existing >= 0) return existing + 1;
  list.push({ url: href, text });
  return list.length;
}

function linkText(tokens: Token[], idx: number): string {
  let text = '';
  for (let i = idx + 1; i < tokens.length && tokens[i].type !== 'link_close'; i++) {
    if (tokens[i].type === 'text' || tokens[i].type === 'code_inline') text += tokens[i].content;
  }
  return text.trim();
}

md.renderer.rules.link_open = (tokens, idx, _options, env: ParserEnv) => {
  const primary = env.theme?.primary || '#059669';
  const rawHref = tokens[idx].attrGet('href') || '';
  const isAutolink = tokens[idx].markup === 'linkify' || tokens[idx].markup === 'autolink';
  if (env.footnotes?.enabled && isExternalLink(rawHref)) {
    // 裸网址本身就是可复制的文字，不再重复编号
    if (isAutolink) {
      env.footnotes.stack.push(0);
      return `<span style="color: ${primary}; word-break: break-all;">`;
    }
    const number = footnoteNumber(env, rawHref, linkText(tokens, idx));
    env.footnotes.stack.push(number);
    return `<span data-footnote-ref="${number}" style="color: ${primary}; border-bottom: 1px dashed ${primary};">`;
  }
  env.footnotes?.stack.push(-1);
  const href = md.utils.escapeHtml(rawHref);
  return `<a href="${href}" target="_blank" rel="noopener noreferrer" style="color: ${primary}; text-decoration: none; border-bottom: 1px dashed ${primary}; outline: none; cursor: pointer;">`;
};
md.renderer.rules.link_close = (_tokens, _idx, _options, env: ParserEnv) => {
  const number = env.footnotes?.stack.pop();
  if (number === undefined || number === -1) return `</a>`;
  if (number === 0) return `</span>`;
  const primary = env.theme?.primary || '#059669';
  return `</span><sup style="color: ${primary}; font-size: 11px; margin-left: 1px;">[${number}]</sup>`;
};

md.renderer.rules.em_open = (_tokens, _idx, _options, env) => {
  const primary = env.theme?.primary || '#059669';
  return `<em style="color: ${primary}; font-style: italic; font-weight: 300;">`;
};
md.renderer.rules.em_close = () => {
  return `</em>`;
};

md.renderer.rules.s_open = () => {
  return `<span style="text-decoration: line-through; color: #9CA3AF;">`;
};
md.renderer.rules.s_close = () => {
  return `</span>`;
};

export interface FootnoteItem {
  url: string;
  text: string;
}

type ParserEnv = {
  theme?: Theme;
  layoutStyle?: LayoutStyle;
  emphasis?: EmphasisConfig;
  /** 外部链接转文末注释：渲染时收集链接，最后追加一个 footnotes 块 */
  footnotes?: { enabled: boolean; items: FootnoteItem[]; stack: number[] };
};

const CUSTOM_COMPONENT_REGEX = /^<(SummaryCard|InfoCard|ScrollCard|LongImageCard|CoverCard|TocCard|AuthorCard|BarChart|Compare)\b([^>]*)>([\s\S]*?)<\/\1>$/i;
const TITLE_ATTR_REGEX = /\btitle=(?:"([^"]*)"|'([^']*)')/i;
const HEIGHT_ATTR_REGEX = /\bheight=(?:"([^"]*)"|'([^']*)')/i;
const COPY_ATTR_REGEX = /\bcopy=(?:"([^"]*)"|'([^']*)')/i;
const HINT_ATTR_REGEX = /\bhint=(?:"([^"]*)"|'([^']*)')/i;
const LIST_MARKER_REGEX = /^(?:[-*+]\s+|\d+\.\s+)/;
const DEFAULT_SCROLL_CARD_HEIGHT = 220;
const DEFAULT_LONG_IMAGE_CARD_HEIGHT = 360;
// 覆盖全部自定义组件——CommonMark HTML block 类型 7 会在空行处终止,
// 用户在卡片里换段就会把标签切碎。这条 ruler 主动扫到闭合标签,把整块吃完。
const SCROLLABLE_COMPONENT_OPEN_REGEX = /^<(ScrollCard|LongImageCard|InfoCard|SummaryCard|CoverCard|TocCard|AuthorCard|BarChart|Compare)\b[^>]*>/i;
const SELF_CLOSING_COMPONENT_REGEX = /^<(\w+)\b([^>]*?)\s*\/>$/;

md.block.ruler.before(
  'html_block',
  'scrollable_component_block',
  (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine];
    const end = state.eMarks[startLine];

    if (state.sCount[startLine] - state.blkIndent >= 4) return false;

    const openingLine = state.src.slice(start, end);
    const openingMatch = openingLine.match(SCROLLABLE_COMPONENT_OPEN_REGEX);
    if (!openingMatch) return false;

    // <TocCard /> 这类自闭合写法单独占一行
    if (/\/>\s*$/.test(openingLine)) {
      if (silent) return true;
      state.line = startLine + 1;
      const token = state.push('html_block', '', 0);
      token.map = [startLine, startLine + 1];
      token.content = openingLine;
      return true;
    }

    const closingTagRegex = new RegExp(`</${openingMatch[1]}>\\s*$`, 'i');

    let nextLine = startLine;

    while (nextLine < endLine) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineEnd = state.eMarks[nextLine];
      const lineText = state.src.slice(lineStart, lineEnd);
      nextLine++;

      if (closingTagRegex.test(lineText)) {
        if (silent) return false;

        state.line = nextLine;
        const token = state.push('html_block', '', 0);
        token.map = [startLine, nextLine];
        token.content = state.getLines(startLine, nextLine, state.blkIndent, true);
        return true;
      }
    }

    return false;
  },
  { alt: ['paragraph', 'reference', 'blockquote'] },
);

// 代码块逐行用 <br/> 连接（不用 white-space:pre，公众号里会渲染出大块空白），
// 缩进和对齐用的连续空格换成不折叠的空格，否则会被 HTML 吞掉
function renderCodeLines(code: string): string {
  return code
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // 行首缩进和行内连续空格（对齐用的）都换成不折叠的空格；单个空格保留，长行在需要时还能在词间折行
      return escaped.replace(/\t/g, '    ').replace(/^ +| {2,}/g, (spaces) => '&nbsp;'.repeat(spaces.length));
    })
    .join('<br/>');
}

function renderInlineLines(content: string, env: ParserEnv): string {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => md.renderInline(line, env))
    .join('<br/>');
}

/* ---------------- 列表、引用里的嵌套块 ----------------
 * 公众号里原生 ul/ol 会被编辑器改写，所以列表一律拍成一行一个 <p>（见 List.tsx），
 * 但层级、起始编号、同一项里的多段文字不能丢；引用里的代码、列表、嵌套引用同理不能丢。
 */

/** 列表里的一行：一个列表项（多段文字用 <br/> 连在一起），按出现顺序拍平，层级记在 depth 上 */
export interface ListLine {
  html: string;
  /** 0 = 顶层 */
  depth: number;
  ordered: boolean;
  /** 有序列表的实际编号（尊重 `3.` 这样的起始号）；无序列表也按位置记一个 */
  index: number;
}

// 嵌在列表项、引用里的代码：用 display:block 的 span 而不是 section，放进 <p> 里也是合法结构
const NESTED_CODE_STYLE = "display: block; margin: 6px 0; padding: 8px 12px; background: rgba(127,127,127,0.10); border-radius: 4px; font-family: Menlo, Consolas, 'Courier New', monospace; font-size: 12px; line-height: 1.6; font-style: normal; font-weight: normal; letter-spacing: 0; text-align: left; word-break: break-all;";
const NESTED_QUOTE_STYLE = 'display: block; margin: 6px 0; padding-left: 12px; border-left: 3px solid rgba(127,127,127,0.35);';

const nestedCodeHtml = (code: string) => `<span style="${NESTED_CODE_STYLE}">${renderCodeLines(code)}</span>`;

const isListOpen = (token: Token) => token.type === 'bullet_list_open' || token.type === 'ordered_list_open';

/**
 * 从 tokens[start]（bullet_list_open / ordered_list_open）开始收集整棵列表，
 * 把每一项按顺序推进 out；返回列表结束后的下一个下标。
 */
function collectList(tokens: Token[], start: number, env: ParserEnv, depth: number, out: ListLine[]): number {
  const open = tokens[start];
  const ordered = open.type === 'ordered_list_open';
  const closeType = ordered ? 'ordered_list_close' : 'bullet_list_close';
  const startAttr = open.attrGet('start');
  const first = startAttr === null || startAttr === '' || Number.isNaN(Number(startAttr)) ? 1 : Number(startAttr);
  let count = 0;
  let i = start + 1;
  while (i < tokens.length && !(tokens[i].type === closeType && tokens[i].level === open.level)) {
    if (tokens[i].type !== 'list_item_open') { i++; continue; }
    const itemLevel = tokens[i].level;
    const line: ListLine = { html: '', depth, ordered, index: first + count++ };
    out.push(line);
    const parts: string[] = [];
    i++;
    while (i < tokens.length && !(tokens[i].type === 'list_item_close' && tokens[i].level === itemLevel)) {
      const token = tokens[i];
      if (isListOpen(token)) {
        i = collectList(tokens, i, env, depth + 1, out);
        continue;
      }
      if (token.type === 'inline') parts.push(md.renderInline(token.content, env));
      else if (token.type === 'fence' || token.type === 'code_block') parts.push(nestedCodeHtml(token.content));
      else if (token.type === 'html_block') {
        const html = sanitizeArticleHtml(token.content).trim();
        if (html) parts.push(html);
      }
      i++;
    }
    line.html = parts.join('<br/>');
    i++; // list_item_close
  }
  return i + 1; // 跳过 list_close
}

/** 引用里一行列表的前缀：缩进 + 编号或圆点 */
function quoteListLine(line: ListLine, env: ParserEnv): string {
  const primary = env.theme?.primary || '#059669';
  const indent = '&nbsp;'.repeat(line.depth * 4);
  const marker = line.ordered ? `${line.index}.` : (line.depth > 0 ? '◦' : '•');
  return `${indent}<span style="color: ${primary}; font-weight: bold; margin-right: 6px;">${marker}</span>${line.html}`;
}

/**
 * 从 tokens[start]（blockquote_open）开始收集引用内容，返回 HTML 和引用结束后的下一个下标。
 * 普通文字之间用 <br/> 分行（和以前一样）；代码、嵌套引用是 display:block 的 span，前后不再补 <br/>。
 */
function collectBlockquote(tokens: Token[], start: number, env: ParserEnv): { html: string; next: number } {
  const openLevel = tokens[start].level;
  const parts: Array<{ html: string; block: boolean }> = [];
  let i = start + 1;
  while (i < tokens.length && !(tokens[i].type === 'blockquote_close' && tokens[i].level === openLevel)) {
    const token = tokens[i];
    if (token.type === 'blockquote_open') {
      const nested = collectBlockquote(tokens, i, env);
      if (nested.html) parts.push({ html: `<span style="${NESTED_QUOTE_STYLE}">${nested.html}</span>`, block: true });
      i = nested.next;
      continue;
    }
    if (isListOpen(token)) {
      const lines: ListLine[] = [];
      i = collectList(tokens, i, env, 0, lines);
      lines.forEach((line) => parts.push({ html: quoteListLine(line, env), block: false }));
      continue;
    }
    if (token.type === 'inline') parts.push({ html: md.renderInline(token.content, env), block: false });
    else if (token.type === 'fence' || token.type === 'code_block') parts.push({ html: nestedCodeHtml(token.content), block: true });
    else if (token.type === 'html_block') {
      const html = sanitizeArticleHtml(token.content).trim();
      if (html) parts.push({ html: `<span style="display: block;">${html}</span>`, block: true });
    }
    i++;
  }
  let html = '';
  parts.forEach((part, index) => {
    const previous = parts[index - 1];
    if (previous && !previous.block && !part.block) html += '<br/>';
    html += part.html;
  });
  return { html: html.trim(), next: i + 1 };
}

/**
 * 标题里的「A | B」分段（编号、标签、副标题）。这些 | 不算分隔符：
 * 反斜杠转义的 \|、行内代码里的 |（如 `a | b`）、拆出来有一段是空的（如「A/B|」）。
 * 不分段时返回只有原文一项的数组。
 */
export function splitHeadingParts(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inCode = false;
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index];
    if (char === '\\' && raw[index + 1] === '|') { current += '\\|'; index++; continue; }
    if (char === '`') inCode = !inCode;
    if (char === '|' && !inCode) { parts.push(current); current = ''; continue; }
    current += char;
  }
  parts.push(current);
  const trimmed = parts.map((part) => part.trim());
  return trimmed.length > 1 && trimmed.every(Boolean) ? trimmed : [raw];
}

function extractMarkdownImages(content: string, env: ParserEnv) {
  const images: Array<{ src: string; alt: string }> = [];

  md.parse(content, env).forEach((token) => {
    token.children?.forEach((child) => {
      if (child.type !== 'image') return;

      const src = safeImageUrl(child.attrGet('src') || '');
      if (!src) return;

      images.push({ src, alt: child.content || '长图' });
    });
  });

  return images;
}

function readAttr(rawAttrs: string, name: string): string | undefined {
  const match = rawAttrs.match(new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`, 'i'));
  if (!match) return undefined;
  return (match[1] ?? match[2] ?? '').trim();
}

function renderAttr(rawAttrs: string, name: string, env: ParserEnv): string {
  const value = readAttr(rawAttrs, name);
  return value ? md.renderInline(value, env) : '';
}

function parseCustomComponent(content: string, env: ParserEnv): BlockComponent | null {
  const match = content.trim().replace(SELF_CLOSING_COMPONENT_REGEX, '<$1$2></$1>').match(CUSTOM_COMPONENT_REGEX);
  if (!match) return null;

  const [, componentName, rawAttrs, rawBody] = match;
  const titleMatch = rawAttrs.match(TITLE_ATTR_REGEX);
  const title = (titleMatch?.[1] ?? titleMatch?.[2] ?? '').trim();
  const body = rawBody.trim();

  if (componentName === 'ScrollCard') {
    const heightMatch = rawAttrs.match(HEIGHT_ATTR_REGEX);
    const rawHeight = (heightMatch?.[1] ?? heightMatch?.[2] ?? '').trim().replace(/px$/i, '');
    const parsedHeight = Number(rawHeight);
    const height = Number.isFinite(parsedHeight)
      ? Math.min(360, Math.max(140, Math.round(parsedHeight)))
      : DEFAULT_SCROLL_CARD_HEIGHT;
    const copyMatch = rawAttrs.match(COPY_ATTR_REGEX);
    const copyMode = (copyMatch?.[1] ?? copyMatch?.[2] ?? '').trim().toLowerCase() === 'expand'
      ? 'expand'
      : 'scroll';
    const hintMatch = rawAttrs.match(HINT_ATTR_REGEX);
    const hint = hintMatch
      ? (hintMatch[1] ?? hintMatch[2] ?? '').trim()
      : undefined;

    return {
      id: '',
      type: 'scroll_card',
      content: md.render(body, env),
      metadata: { title, height, copyMode, hint },
    };
  }

  if (componentName === 'LongImageCard') {
    const heightMatch = rawAttrs.match(HEIGHT_ATTR_REGEX);
    const rawHeight = (heightMatch?.[1] ?? heightMatch?.[2] ?? '').trim().replace(/px$/i, '');
    const parsedHeight = Number(rawHeight);
    const height = Number.isFinite(parsedHeight)
      ? Math.min(720, Math.max(240, Math.round(parsedHeight)))
      : DEFAULT_LONG_IMAGE_CARD_HEIGHT;
    const copyMatch = rawAttrs.match(COPY_ATTR_REGEX);
    const copyMode = (copyMatch?.[1] ?? copyMatch?.[2] ?? '').trim().toLowerCase() === 'scroll'
      ? 'scroll'
      : 'expand';
    const hintMatch = rawAttrs.match(HINT_ATTR_REGEX);
    const hint = hintMatch
      ? (hintMatch[1] ?? hintMatch[2] ?? '').trim()
      : undefined;
    const images = extractMarkdownImages(body, env);

    return {
      id: '',
      type: 'long_image_card',
      content: body,
      metadata: { title, height, copyMode, hint, images },
    };
  }

  if (componentName === 'CoverCard') {
    return {
      id: '',
      type: 'cover_card',
      content: body ? renderInlineLines(body, env) : '',
      metadata: {
        title: title ? md.renderInline(title, env) : '',
        subtitle: renderAttr(rawAttrs, 'subtitle', env),
        kicker: renderAttr(rawAttrs, 'kicker', env),
        date: renderAttr(rawAttrs, 'date', env),
        column: renderAttr(rawAttrs, 'column', env),
      },
    };
  }

  if (componentName === 'TocCard') {
    // 不写条目时留空，parseMarkdownToJSON 收尾时用全文二级标题补齐
    const items = body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => md.renderInline(line.replace(LIST_MARKER_REGEX, ''), env));
    return {
      id: '',
      type: 'toc_card',
      content: '',
      metadata: { title, items, auto: items.length === 0 },
    };
  }

  if (componentName === 'AuthorCard') {
    const ctaRaw = readAttr(rawAttrs, 'cta');
    return {
      id: '',
      type: 'author_card',
      content: body ? renderInlineLines(body, env) : '',
      metadata: {
        name: renderAttr(rawAttrs, 'name', env),
        avatar: safeImageUrl(readAttr(rawAttrs, 'avatar') || ''),
        // 不写 cta 用默认引导语；写 cta="" 表示不要这一行
        cta: ctaRaw === undefined ? undefined : md.renderInline(ctaRaw, env),
      },
    };
  }

  if (componentName === 'BarChart') {
    // 每行「标签 | 数值」，数值可以带 % 或单位
    const items = body.split(/\r?\n/)
      .map((line) => line.trim().replace(LIST_MARKER_REGEX, ''))
      .filter((line) => line.includes('|'))
      .map((line) => {
        const cut = line.lastIndexOf('|');
        const display = line.slice(cut + 1).trim();
        const value = Number.parseFloat(display.replace(/[^\d.-]/g, ''));
        return { label: md.renderInline(line.slice(0, cut).trim(), env), display, value: Number.isFinite(value) ? value : 0 };
      });
    return {
      id: '',
      type: 'bar_chart',
      content: '',
      metadata: {
        title: title ? md.renderInline(title, env) : '',
        note: renderAttr(rawAttrs, 'note', env),
        items,
        percent: items.length > 0 && items.every((item) => item.display.endsWith('%')),
      },
    };
  }

  if (componentName === 'Compare') {
    // 每行「左 | 右」
    const rows = body.split(/\r?\n/)
      .map((line) => line.trim().replace(LIST_MARKER_REGEX, ''))
      .filter(Boolean)
      .map((line) => {
        const [a, ...b] = line.split('|');
        return [md.renderInline(a.trim(), env), md.renderInline(b.join('|').trim(), env)] as [string, string];
      });
    return {
      id: '',
      type: 'compare',
      content: '',
      metadata: {
        left: renderAttr(rawAttrs, 'left', env) || '误区',
        right: renderAttr(rawAttrs, 'right', env) || '真相',
        rows,
      },
    };
  }

  if (componentName === 'InfoCard') {
    return {
      id: '',
      type: 'info_card',
      content: renderInlineLines(body, env),
      metadata: { title },
    };
  }

  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items = lines
    .filter((line) => LIST_MARKER_REGEX.test(line))
    .map((line) => md.renderInline(line.replace(LIST_MARKER_REGEX, ''), env));
  const contentLines = lines.filter((line) => !LIST_MARKER_REGEX.test(line));

  return {
    id: '',
    type: 'summary_card',
    content: renderInlineLines(contentLines.join('\n'), env),
    metadata: {
      title,
      items: items.length > 0 ? items : undefined,
    },
  };
}

export const parseMarkdownToJSON = (
  markdown: string,
  theme?: Theme,
  layoutStyle?: LayoutStyle,
  emphasis?: EmphasisConfig,
  options: { linkFootnotes?: boolean } = {},
): BlockComponent[] => {
  const env: ParserEnv = {
    theme,
    layoutStyle,
    emphasis,
    footnotes: { enabled: Boolean(options.linkFootnotes), items: [], stack: [] },
  };
  const tokens = md.parse(markdown, env);
  const components: BlockComponent[] = [];
  let blockLine = 0;
  const emit = (component: BlockComponent) => {
    component.line = blockLine;
    components.push(component);
  };
  
  // We'll process the flat token array into our Component structure
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    // 顶层块的源码起始行（0 起），给滚动同步做锚点
    if (token.level === 0 && token.map) blockLine = token.map[0];

    if (token.type === 'heading_open') {
      const tag = token.tag;
      const contentToken = tokens[i + 1];
      const rawText = contentToken.content;
      const parts = splitHeadingParts(rawText);

      // h3：小节标题，支持可选「标签 | 标题」
      if (tag === 'h3') {
        const hasLabel = parts.length > 1;
        emit({
          id: '',
          type: 'heading3',
          content: md.renderInline(hasLabel ? parts.slice(1).join(' | ') : rawText, env),
          metadata: {
            label: hasLabel ? md.renderInline(parts[0], env) : undefined,
          },
        });
        i += 3;
        continue;
      }

      // h4-h6：段落小标题，按级别分三档视觉装置
      if (tag !== 'h1' && tag !== 'h2') {
        const level = tag === 'h4' ? 4 : tag === 'h5' ? 5 : 6;
        emit({
          id: '',
          type: 'heading4',
          content: md.renderInline(rawText, env),
          metadata: { level },
        });
        i += 3;
        continue;
      }

      const isH1 = tag === 'h1';
      
      let props: { num?: string; sub?: string; step?: string } = {};
      let mainContent = rawText;

      if (parts.length > 1) {
        if (isH1) {
          if (parts.length >= 3) {
            props = { num: parts[0], sub: parts[2] };
            mainContent = parts[1];
          } else if (parts.length === 2) {
            props = { num: parts[0] };
            mainContent = parts[1];
          }
        } else {
          props = { step: parts[0] };
          mainContent = parts.slice(1).join(' | ');
        }
      }

      emit({
        id: '',
        type: isH1 ? 'title' : 'subtitle',
        content: md.renderInline(mainContent, env),
        metadata: {
          num: props.num ? md.renderInline(props.num, env) : undefined,
          sub: props.sub ? md.renderInline(props.sub, env) : undefined,
          step: props.step ? md.renderInline(props.step, env) : undefined,
        }
      });
      i += 3; // heading_open, inline, heading_close
      continue;
    }

    if (token.type === 'html_block' || token.type === 'html_inline') {
      const customComponent = parseCustomComponent(token.content, env);
      if (customComponent) {
        emit(customComponent);
        i++;
        continue;
      }
      // 不是自定义组件的原生 HTML：过滤后原样输出，不能静默丢掉（注释、全被过滤掉的空壳才跳过）
      const html = sanitizeArticleHtml(token.content).trim();
      if (html) {
        emit({
          id: '',
          type: 'html',
          content: html,
        });
      }
      i++;
      continue;
    }

    if (token.type === 'hr') {
      emit({
        id: '',
        type: 'divider',
        content: '',
      });
      i++;
      continue;
    }

    if (token.type === 'paragraph_open') {
      const contentToken = tokens[i + 1];

      const customComponent = parseCustomComponent(contentToken.content, env);
      if (customComponent) {
        emit(customComponent);
        i += 3;
        continue;
      }
      
      // Check if paragraph contains image(s)
      const imageTokens = contentToken.children?.filter(t => t.type === 'image') || [];
      if (imageTokens.length > 0) {
        const images = imageTokens.map(img => ({
          src: safeImageUrl(img.attrGet('src') || ''),
          alt: img.content || ''
        }));
        emit({
          id: '',
          type: 'image',
          content: images[0].src,
          metadata: { alt: images[0].alt, images: images.length > 1 ? images : undefined }
        });
        i += 3;
        continue;
      }
      
      if (contentToken.content.trim() === '---') {
         emit({
          id: '',
          type: 'divider',
          content: '',
        });
      } else {
        // Here we could handle strong/highlight individually, but for standard paragraphs we can parse the inline tokens
        // For simplicity right now, we just pass the RAW content containing markdown or parse the inline text
        // If contentToken has bold (`**`), we might want to flag it or extract it.
        // Or we can let paragraph render inline HTML safely. Let's pass the raw text and parse later, or process children.
        
        emit({
          id: '',
          type: 'paragraph',
          content: md.renderInline(contentToken.content, env), 
        });
      }
      i += 3;
      continue;
    }

    if (token.type === 'blockquote_open') {
      const quote = collectBlockquote(tokens, i, env);
      emit({
        id: '',
        type: 'quote',
        content: quote.html,
      });
      i = quote.next;
      continue;
    }

    if (isListOpen(token)) {
      const lines: ListLine[] = [];
      const next = collectList(tokens, i, env, 0, lines);
      emit({
        id: '',
        type: 'list',
        content: JSON.stringify(lines),
        metadata: { ordered: token.type === 'ordered_list_open' },
      });
      i = next;
      continue;
    }

    if (token.type === 'fence' || token.type === 'code_block') {
      emit({
        id: '',
        type: 'code_block',
        content: renderCodeLines(token.content),
        metadata: { language: token.info }
      });
      i++;
      continue;
    }

    if (token.type === 'table_open') {
       let headers: string[] = [];
       const rows: string[][] = [];
       // 列对齐（|:-:|--:|）：markdown-it 写在 th/td 的 style 上，取表头那一行的
       let aligns: Array<'left' | 'center' | 'right' | ''> = [];
       i++;
       while (i < tokens.length && tokens[i].type !== 'table_close') {
          if (tokens[i].type === 'tr_open') {
             let isHeader = false;
             const rowData: string[] = [];
             const rowAligns: typeof aligns = [];
             i++;
             while (i < tokens.length && tokens[i].type !== 'tr_close') {
                if (tokens[i].type === 'th_open') isHeader = true;
                if (tokens[i].type === 'th_open' || tokens[i].type === 'td_open') {
                   const align = /text-align:\s*(left|center|right)/.exec(tokens[i].attrGet('style') || '')?.[1];
                   rowAligns.push((align as 'left' | 'center' | 'right' | undefined) ?? '');
                }
                if (tokens[i].type === 'inline') {
                   rowData.push(md.renderInline(tokens[i].content, env));
                }
                i++;
             }
             if (isHeader) { headers = rowData; aligns = rowAligns; }
             else rows.push(rowData);
          }
          i++;
       }
       emit({
          id: '',
          type: 'table',
          content: rows,
          metadata: aligns.some(Boolean) ? { headers, aligns } : { headers }
       });
       i++;
       continue;
    }
    
    i++;
  }

  // 先按内容定 id，再补导读和阅读时长：这两项随全文变化，不该让对应块每次按键都重建
  assignStableIds(components);

  // 空的导读卡用全文二级标题补齐（最多 6 条）
  const headings = components
    .filter((component) => component.type === 'subtitle')
    .map((component) => component.content as string)
    .slice(0, 6);
  components.forEach((component) => {
    if (component.type === 'toc_card' && component.metadata?.auto) {
      component.metadata.items = headings;
    }
  });

  // 刊头上的阅读时长：按正文字数估算（每分钟约 400 字，不算图片和链接地址）
  const readMinutes = Math.max(1, Math.round(markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/<[^>]+>/g, '')
    .replace(/[\s#>*_`|~-]/g, '').length / 400));
  components.forEach((component) => {
    if (component.type === 'cover_card') component.metadata = { ...component.metadata, readMinutes };
  });

  const footnotes = env.footnotes?.items ?? [];
  if (footnotes.length) {
    components.push({
      id: 'footnotes',
      type: 'footnotes',
      content: footnotes.map((item) => ({ url: item.url, text: item.text })),
    });
  }

  return components;
};
