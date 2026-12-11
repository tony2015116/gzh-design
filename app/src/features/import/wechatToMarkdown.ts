/**
 * 公众号正文（#js_content）→ 萝卜的 Markdown。
 *
 * 思路来自火星编辑器（Mars Editor，MIT 协议）的 wechatArticle.ts：公众号编辑器生成的 HTML 很固定——
 * 一层套一层带内联样式的 <section>，加粗写在 span 的 font-weight 上，卡片是带底色的 section，
 * 引用是左边一条竖线的 section——所以不用通用的 HTML 转换器去猜，按这套写法逐个节点走一遍就行。
 *
 * 和 Mars 不同的地方：萝卜没有 `> [!tip]` 和 `[^1]` 脚注语法，
 * 色块卡片转成 <InfoCard>，文末参考资料转成普通列表，正文里的 [1] 保留原样。
 *
 * 只用标准 DOM 接口（不依赖 element.style），在 Node 测试里用 domino 也能跑。
 */
import { parseStyle } from './schemeSniff';

interface Ctx {
  base: string;
  /** 正文根节点和它的字数：和全文差不多宽的「框」是页面外壳，不是卡片 */
  root: Element;
  total: number;
}

const style = (el: Element) => parseStyle(el.getAttribute('style'));

function absolute(href: string | null, ctx: Ctx): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('javascript:') || trimmed === '#') return null;
  try {
    return new URL(trimmed, ctx.base).toString();
  } catch {
    return null;
  }
}

/**
 * 只转义会改变意思的字符。中文正文里词中间的 * 和 _ 几乎不出现，转义多了编辑区里满屏反斜杠。
 * 方括号只在后面紧跟 ( 时才会被读成链接，单独的 [1] 原样保留。
 */
function escapeText(text: string): string {
  return text.replace(/([\\`*_])/g, '\\$1').replace(/\]\(/g, '\\](');
}

/** 合并源码里的缩进空白（含 &nbsp;） */
function normalizeText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\u200b|\u200c|\u200d|\ufeff/g, '').replace(/\s+/g, ' ');
}

const HEADINGS: Record<string, number> = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 };

/** 只有一个网址的文字：公众号常把参考链接写成斜体，套上标记只会和旁边的 ** 撞成 *** */
const BARE_URL = /^<?(https?:\/\/|www\.)[^\s<>]+>?$/i;

/** 不管里面写了什么都不属于正文的元素 */
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'BUTTON', 'FORM', 'INPUT', 'MPVOICE', 'MPPROFILE', 'MP-COMMON-PROFILE', 'QQMUSIC', 'MP-COMMON-VIDEOSNAP', 'MP-MINIPROGRAM']);

/** 自成一块的元素：前后都要断开，不能和旁边的文字连成一行 */
const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'FIGURE', 'FIGCAPTION', 'ADDRESS']);

function cssLength(value: string | undefined): number {
  const m = /^([\d.]*\d)(px|pt|em|rem)?$/.exec((value || '').trim());
  if (!m) return 0;
  const n = parseFloat(m[1]);
  // 公众号编辑器把引用竖线写成 .25em
  return m[2] === 'em' || m[2] === 'rem' ? n * 16 : m[2] === 'pt' ? (n * 4) / 3 : n;
}

/** 左边框：border-left 简写或分开写的 width / style */
function leftBar(decls: Record<string, string>): boolean {
  const shorthand = (decls['border-left'] || '').split(/\s+/);
  const width = cssLength(decls['border-left-width']) || Math.max(0, ...shorthand.map(cssLength));
  const lineStyle = decls['border-left-style'] || shorthand.find((part) => /^(solid|dashed|dotted|double|groove|ridge|inset|outset)$/i.test(part)) || '';
  return width >= 2 && Boolean(lineStyle) && lineStyle !== 'none';
}

function filled(decls: Record<string, string>): boolean {
  const fill = (decls['background-color'] || decls.background || '').trim();
  if (!fill || /url\(/i.test(fill)) return false;
  if (/^(transparent|none|initial|inherit)$/i.test(fill)) return false;
  if (/rgba\([^)]*,\s*0\s*\)$/i.test(fill)) return false;
  // 纯白底在白纸上看不出来，不算卡片
  if (/^(#fff(fff)?|white|rgb\(\s*255,\s*255,\s*255\s*\))$/i.test(fill)) return false;
  return true;
}

/**
 * 公众号编辑器没有提示框和引用块：「框」是带底色或左竖线的 <section>。
 * 左边有竖线的当引用（即使也有底色），只有底色的当提示卡片。只认最外层的框，嵌套的会叠成 > >。
 */
function boxKind(el: Element, ctx: Ctx): 'callout' | 'quote' | null {
  const decls = style(el);
  if (!Object.keys(decls).length) return null;
  const len = (el.textContent ?? '').trim().length;
  if (len < 6 || len > ctx.total * 0.6) return null;
  if (el.querySelector('img')) return null;
  const kind = leftBar(decls) ? 'quote' : filled(decls) ? 'callout' : null;
  if (!kind) return null;
  for (let up = el.parentElement; up && up !== ctx.root; up = up.parentElement) {
    if (BLOCKS.has(up.tagName.toUpperCase()) && boxKind(up, ctx)) return null;
  }
  return kind;
}

/** 整块内容放进引用；空行写成 >，否则引用会断成两段 */
function quoteLines(inner: string): string {
  return inner
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}`.trimEnd() : '>'))
    .join('\n');
}

function renderChildren(node: Node, ctx: Ctx): string {
  let out = '';
  node.childNodes.forEach((child) => {
    out += renderNode(child, ctx);
  });
  return out;
}

/**
 * 文末参考资料的一行：公众号写成一行 flex，左边一个固定宽度的 [1]，右边是内容。
 * 不认出来的话，[1] 和内容会挤成一团。
 */
function refEntry(el: Element): { n: string; body: Element } | null {
  const kids = Array.from(el.children);
  if (kids.length !== 2) return null;
  const m = /^\[(\d{1,3})\]$/.exec((kids[0].textContent ?? '').trim());
  return m ? { n: m[1], body: kids[1] } : null;
}

function isBoldWeight(weight: string | undefined): boolean {
  if (!weight) return false;
  return weight === 'bold' || weight === 'bolder' || parseInt(weight, 10) >= 600;
}

function renderNode(node: Node, ctx: Ctx): string {
  if (node.nodeType === 3 /* TEXT_NODE */) return escapeText(normalizeText(node.nodeValue ?? ''));
  if (node.nodeType !== 1 /* ELEMENT_NODE */) return '';

  const el = node as Element;
  const tag = el.tagName.toUpperCase();
  if (DROP.has(tag)) return '';
  const decls = style(el);
  // 公众号把一些片段藏起来而不是删掉；读者看不到的，草稿里也不要
  if ((decls.display || '').trim() === 'none' || (decls.visibility || '').trim() === 'hidden' && el !== ctx.root) return '';

  const ref = refEntry(el);
  if (ref) {
    const body = renderChildren(ref.body, ctx).replace(/\s+/g, ' ').trim();
    // **来源：**https://… 中间没空格会读成一个词
    const spaced = body.replace(/(\*\*)(?=https?:\/\/)/g, '$1 ');
    return spaced ? `\n\n- [${ref.n}] ${spaced}\n\n` : '';
  }

  if (tag in HEADINGS) {
    const text = renderChildren(el, ctx).replace(/\s+/g, ' ').trim();
    return text ? `\n\n${'#'.repeat(HEADINGS[tag])} ${text}\n\n` : '';
  }

  switch (tag) {
    case 'SUP': {
      const text = normalizeText(el.textContent ?? '').trim();
      return /^\[\d{1,3}\]$/.test(text) ? text : escapeText(text);
    }
    case 'BR':
      return '\n';
    case 'HR':
      return '\n\n---\n\n';
    case 'IMG': {
      // 公众号的真实地址在 data-src，src 是懒加载占位
      const src = absolute(el.getAttribute('data-src') ?? el.getAttribute('src'), ctx);
      if (!src || !/^https?:/i.test(src)) return '';
      const alt = normalizeText(el.getAttribute('alt') ?? '').replace(/[[\]]/g, '').trim();
      return `\n\n![${alt}](${src})\n\n`;
    }
    case 'A': {
      const text = renderChildren(el, ctx).trim();
      if (!text) return '';
      const href = absolute(el.getAttribute('href'), ctx);
      return href && /^https?:/i.test(href) ? `[${text}](${href})` : text;
    }
    case 'STRONG':
    case 'B': {
      const text = renderChildren(el, ctx).trim();
      if (!text) return '';
      return BARE_URL.test(text) || /^\*\*[\s\S]*\*\*$/.test(text) ? text : `**${text}**`;
    }
    case 'SPAN':
    case 'FONT': {
      // 公众号编辑器的加粗是 span 上的 font-weight，不是 <strong>
      const text = renderChildren(el, ctx);
      if (!isBoldWeight(decls['font-weight'])) return text;
      const trimmed = text.trim();
      if (!trimmed || /^\*\*/.test(trimmed) || BARE_URL.test(trimmed)) return text;
      const [, before, core, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, ''];
      return `${before}**${core}**${after}`;
    }
    case 'EM':
    case 'I': {
      const text = renderChildren(el, ctx).trim();
      if (!text) return '';
      return BARE_URL.test(text) ? text : `*${text}*`;
    }
    case 'DEL':
    case 'S':
    case 'STRIKE': {
      const text = renderChildren(el, ctx).trim();
      return text ? `~~${text}~~` : '';
    }
    case 'CODE': {
      if (el.closest('pre')) return '';
      const text = normalizeText(el.textContent ?? '').trim();
      return text ? `\`${text}\`` : '';
    }
    case 'PRE': {
      // 公众号的代码块常把每行放进 <code> 或用 <br> 分行
      const lines: string[] = [];
      const walk = (n: Node) => {
        if (n.nodeType === 3) lines.push((lines.pop() ?? '') + (n.nodeValue ?? ''));
        else if (n.nodeType === 1) {
          const t = (n as Element).tagName.toUpperCase();
          if (t === 'BR') { lines.push(''); return; }
          n.childNodes.forEach(walk);
          if (t === 'CODE' && (n as Element).parentElement?.tagName.toUpperCase() === 'PRE' && (n as Element).nextElementSibling) lines.push('');
        }
      };
      el.childNodes.forEach(walk);
      const code = lines.join('\n').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
      return code ? `\n\n\`\`\`\n${code}\n\`\`\`\n\n` : '';
    }
    case 'BLOCKQUOTE': {
      const inner = tidy(renderChildren(el, ctx));
      return inner ? `\n\n${quoteLines(inner)}\n\n` : '';
    }
    case 'UL':
    case 'OL':
      return renderList(el, ctx);
    case 'LI':
      return `\n\n${renderChildren(el, ctx).trim()}\n\n`;
    case 'TABLE':
      return renderTable(el, ctx);
    default:
      break;
  }

  if (BLOCKS.has(tag)) {
    const kind = boxKind(el, ctx);
    if (kind) {
      const inner = tidy(renderChildren(el, ctx));
      if (!inner) return '';
      if (kind === 'quote') return `\n\n${quoteLines(inner)}\n\n`;
      // 卡片第一行通常是加粗的标题
      const lines = inner.split('\n');
      const lead = /^\*\*(.{1,30}?)\*\*$/.exec(lines[0].trim());
      const title = lead ? lead[1].trim().replace(/"/g, '“') : '';
      const body = (title ? lines.slice(1).join('\n') : inner).trim();
      if (!body) return `\n\n**${title}**\n\n`;
      // InfoCard 里只放一段话：多段并成一段，列表和图片之类的就不包卡片了
      if (/^(\s*[-*]\s|\s*\d+\.\s|!\[|```|>)/m.test(body)) return `\n\n${title ? `**${title}**\n\n` : ''}${body}\n\n`;
      const text = body.split(/\n+/).map((line) => line.trim()).filter(Boolean).join('');
      return `\n\n<InfoCard${title ? ` title="${title}"` : ''}>\n${text}\n</InfoCard>\n\n`;
    }
  }

  const inner = renderChildren(el, ctx);
  return BLOCKS.has(tag) ? `\n\n${inner}\n\n` : inner;
}

function renderList(list: Element, ctx: Ctx): string {
  const ordered = list.tagName.toUpperCase() === 'OL';
  const lines: string[] = [];
  let n = Number(list.getAttribute('start')) || 1;
  for (const item of Array.from(list.children)) {
    if (item.tagName.toUpperCase() !== 'LI') continue;
    const body = tidy(renderChildren(item, ctx));
    if (!body) continue;
    const marker = ordered ? `${n++}. ` : '- ';
    lines.push(marker + body.split('\n').filter((line) => line.trim()).join(`\n${' '.repeat(marker.length)}`));
  }
  return lines.length ? `\n\n${lines.join('\n')}\n\n` : '';
}

/**
 * 形状规整时转成 Markdown 表格。合并单元格、多行表头 Markdown 表达不了，
 * 那种表就按行留成文字，不硬凑成一张意思不对的表。
 */
function renderTable(table: Element, ctx: Ctx): string {
  const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
    Array.from(tr.children)
      .filter((cell) => /^(TD|TH)$/.test(cell.tagName.toUpperCase()))
      .map((cell) => ({
        text: renderChildren(cell, ctx).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim(),
        merged: Number(cell.getAttribute('colspan') || 1) > 1 || Number(cell.getAttribute('rowspan') || 1) > 1,
      })),
  );
  const usable = rows.filter((cells) => cells.length);
  if (!usable.length) return '';
  const width = usable[0].length;
  if (width < 2 || usable.some((cells) => cells.length !== width || cells.some((cell) => cell.merged))) {
    return `\n\n${usable.map((cells) => cells.map((cell) => cell.text).filter(Boolean).join(' ')).join('\n\n')}\n\n`;
  }
  const [head, ...body] = usable.map((cells) => cells.map((cell) => cell.text));
  return `\n\n${[`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...body.map((cells) => `| ${cells.join(' | ')} |`)].join('\n')}\n\n`;
}

/** 收拾走完一遍留下的空白：每个块都无条件断行，最后统一合并空行 */
function tidy(markdown: string): string {
  return markdown
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+(?![-*\d])/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    // 一行加粗被拆成几个 span，前后相接成 ****：本来就是同一段加粗
    .replace(/\*\*\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 文末「参考资料」标题后面紧跟编号列表时保留标题；列表项挤在一起时去掉中间空行 */
function tightenReferences(markdown: string): string {
  return markdown.replace(/(^- \[\d{1,3}\] .*$)\n\n(?=- \[\d{1,3}\] )/gm, '$1\n');
}

export function wechatToMarkdown(content: Element, base: string): string {
  const ctx: Ctx = { base, root: content, total: (content.textContent ?? '').trim().length };
  let out = tidy(renderNode(content, ctx));
  // 合并连续的引用块之间多出来的空行不影响渲染；参考资料列表收紧
  for (let i = 0; i < 3; i++) out = tightenReferences(out);
  return out;
}
