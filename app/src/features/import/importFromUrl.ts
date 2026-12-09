/**
 * 从链接导入文章：网页 → Markdown 草稿。
 *
 * 两条路：
 * - 公众号文章（mp.weixin.qq.com/s…）：由桌面端本机直接取网页，正文固定在 #js_content 里，
 *   在本机转成 Markdown，网址不发给任何第三方。第三方抓取服务取公众号会被拦在「环境异常」验证页。
 * - 其他网页：判断 DOM 里哪块是正文、还要能跑 JavaScript 渲染，这些交给 Jina Reader（r.jina.ai）。
 *   代价要说清楚：网址会发给它。只发网址，凭据、草稿都不经过它。
 *
 * 图片：默认由桌面端下载、交给 PicGo 传到你的图床，正文里换成图床链接（见 rehostImages）。
 * 公众号的图片在微信以外的地方多半显示不了（防盗链），不转存基本等于没有图。
 */
import TurndownService from 'turndown';
import { findArticleImages, replaceArticleImage } from '../images/imageReferences';

export interface ImportedArticle {
  title: string;
  markdown: string;
  /** 原文地址（跟随跳转后的） */
  url: string;
  via: 'wechat' | 'reader';
}

export function normalizeUrl(input: string): string {
  const text = input.trim();
  if (!text) throw new Error('请先填写网址。');
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('这不像一个网址。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('只能导入 http / https 网页。');
  return url.href;
}

export function isWechatArticle(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return hostname === 'mp.weixin.qq.com' && pathname.startsWith('/s');
  } catch {
    return false;
  }
}

/* ---------------- HTML → Markdown ---------------- */

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
    hr: '---',
  });
  service.remove(['script', 'style', 'noscript', 'iframe', 'svg', 'button', 'form', 'input', 'mpvoice', 'mpprofile', 'mp-common-profile', 'qqmusic'] as never);
  // 图片：公众号用 data-src 懒加载，真实地址不在 src 里
  service.addRule('lazyImage', {
    filter: 'img',
    replacement: (_content, node) => {
      const image = node as HTMLElement;
      const src = image.getAttribute('data-src') || image.getAttribute('src') || '';
      if (!/^https?:\/\//i.test(src)) return '';
      const alt = (image.getAttribute('alt') || '').replace(/[[\]\n]/g, '').trim();
      return `\n\n![${alt}](${src})\n\n`;
    },
  });
  // 列表项：「- 文字」「1. 文字」，不要 turndown 默认的「-   文字」
  service.addRule('compactListItem', {
    filter: 'li',
    replacement: (content, node) => {
      const item = node as HTMLElement;
      const parent = item.parentNode as HTMLElement | null;
      let prefix = '- ';
      if (parent?.nodeName === 'OL') {
        const start = Number(parent.getAttribute('start')) || 1;
        prefix = `${start + Array.prototype.indexOf.call(parent.children, item)}. `;
      }
      const body = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n/gm, `\n${' '.repeat(prefix.length)}`);
      return prefix + body.trimEnd() + (item.nextSibling ? '\n' : '');
    },
  });
  // 只有空白或零宽字符的加粗（公众号编辑器里很常见）不要变成 ****
  service.addRule('emptyEmphasis', {
    filter: (node) => ['STRONG', 'B', 'EM', 'I'].includes(node.nodeName) && !(node.textContent || '').replace(/[\s\u200b\u00a0]/g, '') && !node.querySelector('img'),
    replacement: (content) => content,
  });
  return service;
}

/** 收拾转换结果：零宽字符、行尾空白、连续空行 */
export function tidyMarkdown(markdown: string): string {
  return markdown
    .replace(/\u200b|\u200c|\u200d|\ufeff/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function htmlToMarkdown(html: string | HTMLElement): string {
  return tidyMarkdown(createTurndown().turndown(html as never));
}

/* ---------------- 公众号 ---------------- */

const textOf = (doc: Document, selector: string) => (doc.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim();
const metaOf = (doc: Document, property: string) =>
  (doc.querySelector(`meta[property="${property}"], meta[name="${property}"]`)?.getAttribute('content') || '').trim();

/** 从公众号文章页面里取出标题、公众号名和正文 */
export function extractWechatArticle(doc: Document, url: string): ImportedArticle {
  const content = doc.querySelector('#js_content');
  if (!content) {
    const pageTitle = (doc.title || '').trim();
    if (/环境异常|验证/.test(pageTitle + textOf(doc, 'body').slice(0, 200))) {
      throw new Error('公众号要求验证（「环境异常」），这次没取到正文。稍等几分钟再试，或者在微信里打开一次这篇文章。');
    }
    throw new Error('没有找到正文：文章可能已被删除、需要付费，或者这不是一篇图文消息。');
  }
  const title = textOf(doc, '#activity-name') || metaOf(doc, 'og:title') || '未命名文章';
  const account = textOf(doc, '#js_name');
  const body = htmlToMarkdown(content as HTMLElement);
  if (!body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() && !/!\[/.test(body)) {
    throw new Error('正文是空的：可能是视频、音频或纯图片消息。');
  }
  const header = `# ${title}`;
  const byline = account ? `\n\n> 来源：${account}` : '';
  return { title, markdown: `${header}${byline}\n\n${body}\n`, url, via: 'wechat' };
}

/* ---------------- 其他网页：Jina Reader ---------------- */

export const READER_ENDPOINT = 'https://r.jina.ai/';

interface ReaderResponse {
  code?: number;
  data?: { title?: string; url?: string; content?: string };
  message?: string;
  readableMessage?: string;
}

export function parseReaderResponse(body: ReaderResponse, url: string): ImportedArticle {
  const content = tidyMarkdown(body?.data?.content || '');
  if (!content) throw new Error(body?.readableMessage || body?.message || '没有提取到正文。登录墙、付费墙后面的页面取不到。');
  const title = (body.data?.title || '').trim() || '未命名文章';
  const markdown = /^#\s/.test(content) ? content : `# ${title}\n\n${content}`;
  return { title, markdown: `${markdown}\n`, url: body.data?.url || url, via: 'reader' };
}

/* ---------------- 图片转存到 PicGo ---------------- */

export interface RehostOptions {
  /** 下载一张图，返回图片数据 */
  download: (url: string) => Promise<Blob>;
  /** 传到图床，返回新地址 */
  upload: (blob: Blob) => Promise<string>;
  prepare?: (blob: Blob) => Promise<Blob>;
  onProgress?: (done: number, total: number) => void;
  /** 只转存这些地址（默认正文里所有网络图片） */
  only?: (src: string) => boolean;
}

export interface RehostResult {
  markdown: string;
  uploaded: number;
  failed: number;
  firstError?: string;
}

/** 正文里的网络图片逐张下载并传到图床，换成图床链接；失败的保留原地址 */
export async function rehostImages(markdown: string, options: RehostOptions): Promise<RehostResult> {
  const sources = [...new Set(findArticleImages(markdown).map((image) => image.src).filter((src) => /^https?:\/\//i.test(src) && (options.only?.(src) ?? true)))];
  const mapped = new Map<string, string>();
  let failed = 0;
  let firstError: string | undefined;
  for (let index = 0; index < sources.length; index++) {
    options.onProgress?.(index, sources.length);
    const src = sources[index];
    try {
      let blob = await options.download(src);
      if (options.prepare) blob = await options.prepare(blob).catch(() => blob);
      mapped.set(src, await options.upload(blob));
    } catch (error) {
      failed++;
      firstError ??= error instanceof Error ? error.message : String(error);
    }
  }
  options.onProgress?.(sources.length, sources.length);

  // 从后往前替换，前面图片的位置不受影响
  let next = markdown;
  const images = findArticleImages(next).filter((image) => mapped.has(image.src)).reverse();
  for (const image of images) next = replaceArticleImage(next, image, mapped.get(image.src)!);
  return { markdown: next, uploaded: mapped.size, failed, firstError };
}
