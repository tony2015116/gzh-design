/**
 * 从链接导入文章：网页 → Markdown 草稿。纯转换逻辑，流程编排在 importService.ts。
 *
 * 两条路（做法参考火星编辑器 Mars Editor 的 reader.ts / wechatArticle.ts，MIT 协议）：
 * - 公众号文章（mp.weixin.qq.com）：由桌面端本机直接取网页，正文固定在 #js_content 里，
 *   在本机转成 Markdown（wechatToMarkdown.ts），网址不发给任何第三方。
 *   第三方抓取服务取公众号会被拦在「环境异常」验证页。
 * - 其他网页：判断哪块是正文、还要能跑 JavaScript 渲染，这些交给 Jina Reader（r.jina.ai）。
 *   代价要说清楚：网址会发给它。只发网址，凭据、草稿都不经过它。
 *
 * 图片：默认由桌面端下载，存进本机的 images/ 文件夹，正文里写 images/xxx.jpg；
 * 也可以选传到 PicGo 图床。公众号的图片在微信以外多半显示不了（防盗链），不转存基本等于没有图。
 */
import TurndownService from 'turndown';
import { findArticleImages, replaceArticleImage } from '../images/imageReferences';
import { wechatToMarkdown } from './wechatToMarkdown';

export interface ImportedArticle {
  title: string;
  /** 整篇草稿：标题、来源行、正文 */
  markdown: string;
  /** 原文地址（跟随跳转后的） */
  url: string;
  via: 'wechat' | 'reader';
  /** 公众号文章的页面，「扒成方案」直接用，不用再请求一次 */
  doc?: Document;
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
  if (!url.hostname.includes('.')) throw new Error('这不像一个网址。');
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

/* ---------------- 通用 HTML → Markdown（草稿箱导入等） ---------------- */

function createTurndown(): TurndownService {
  const service = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---' });
  service.remove(['script', 'style', 'noscript', 'iframe', 'svg', 'button', 'form', 'input'] as never);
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

/** 公众号编辑器生成的 HTML（草稿箱里的正文）转 Markdown；没有 DOM 时退回通用转换 */
export function htmlToMarkdown(html: string | HTMLElement): string {
  if (typeof html !== 'string') return tidyMarkdown(wechatToMarkdown(html, 'https://mp.weixin.qq.com/'));
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, 'text/html');
    const root = doc.getElementById('root');
    if (root) return tidyMarkdown(wechatToMarkdown(root, 'https://mp.weixin.qq.com/'));
  }
  return tidyMarkdown(createTurndown().turndown(html as never));
}

/* ---------------- 来源行 ---------------- */

export interface ArticleCredit {
  title: string;
  url: string;
  /** 作者、公众号名等，按顺序用 · 连起来 */
  byline?: string;
  /** ISO 时间或页面给的任何日期写法 */
  publishedTime?: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * 标题、一行来源、正文。来源写成引用而不是注释：导入的文章在改写之前是别人的，
 * 预览里要看得见；改完以后删掉也只是一行。
 */
export function composeArticle(credit: ArticleCredit, body: string): string {
  const parts: string[] = [];
  if (credit.title) parts.push(`# ${credit.title}`);
  const line = [`来源：[${hostOf(credit.url)}](${credit.url})`, credit.byline, (credit.publishedTime || '').slice(0, 10)].filter(Boolean);
  parts.push(`> ${line.join(' · ')}`);
  parts.push(body.trim());
  return `${parts.join('\n\n')}\n`;
}

/* ---------------- 公众号 ---------------- */

const textOf = (doc: Document, selector: string) => (doc.querySelector(selector)?.textContent || '').replace(/\s+/g, ' ').trim();
const metaOf = (doc: Document, property: string) =>
  (doc.querySelector(`meta[property="${property}"], meta[name="${property}"]`)?.getAttribute('content') || '').trim();

/** 发布时间：#publish_time 由页面脚本填，抓下来的 HTML 里是空的；时间戳就写在脚本里 */
export function wechatPublishedTime(html: string): string {
  const match = /(?:var\s+)?(?:oriCreateTime|create_time|ct)\s*=\s*['"]?(\d{10})['"]?/.exec(html);
  if (!match) return '';
  return new Date(Number(match[1]) * 1000).toISOString();
}

/** 从公众号文章页面里取出标题、作者、公众号名、发布时间和正文 */
export function extractWechatArticle(doc: Document, url: string, html = doc.documentElement?.outerHTML ?? ''): ImportedArticle {
  const content = doc.querySelector('#js_content');
  if (!content) {
    const page = `${doc.title || ''} ${textOf(doc, 'body').slice(0, 400)}`;
    if (/环境异常|完成验证/.test(page)) {
      throw new Error('公众号要求验证（「环境异常」），这次没取到正文。在浏览器里打开一次这篇文章通过验证，过一会儿再试。');
    }
    if (/该内容已被发布者删除|内容已删除|此内容因违规无法查看|内容无法查看/.test(page)) {
      throw new Error('这篇文章已经被发布者删除，或者因违规无法查看。');
    }
    throw new Error('没有找到正文：文章可能需要付费，或者这不是一篇图文消息的地址。');
  }
  const title = textOf(doc, '#activity-name') || metaOf(doc, 'og:title') || '未命名文章';
  const byline = [textOf(doc, '#js_author_name'), textOf(doc, '#js_name')].filter(Boolean).join(' · ');
  const body = wechatToMarkdown(content, url);
  if (!body.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() && !/!\[/.test(body)) {
    throw new Error('正文是空的：可能是视频、音频或纯图片消息。');
  }
  return {
    title,
    markdown: composeArticle({ title, url, byline, publishedTime: wechatPublishedTime(html) }, body),
    url,
    via: 'wechat',
    doc,
  };
}

/* ---------------- 其他网页：Jina Reader ---------------- */

export const READER_ENDPOINT = 'https://r.jina.ai/';
/** Jina 自己在慢页面上最多花多久（秒） */
export const READER_TIMEOUT = 30;
/** 我们这边的上限，留够对方冷启动渲染的时间 */
export const READER_REQUEST_TIMEOUT = 90_000;

/** POST 而不是 r.jina.ai/<网址>：网址放在请求体里，# 路由的单页应用不丢片段，也不用操心二次编码 */
export function readerRequest(url: string, key = ''): { url: string; init: RequestInit } {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
    // 图片是文章的一半，要留着
    'X-Retain-Images': 'all',
    // 相对地址按最终跳转到的页面解析
    'X-Base': 'final',
    'X-Timeout': String(READER_TIMEOUT),
  };
  if (key) headers.Authorization = `Bearer ${key}`;
  return { url: READER_ENDPOINT, init: { method: 'POST', headers, body: `url=${encodeURIComponent(url)}` } };
}

/** Jina 拒绝请求时，换成能照着做的话 */
export function explainReaderStatus(status: number): string {
  switch (status) {
    case 401: return 'Jina Reader 拒绝了这次请求（401），稍后再试。';
    case 402: return 'Jina Reader 的免费额度用完了（402），稍后再试。';
    case 429: return '网页提取服务请求太频繁（每分钟 20 次），等一分钟再试。';
    case 451: return '这个页面拒绝被抓取。';
    case 400:
    case 422: return '这个地址抓不出正文：多半是登录墙、付费墙，或者不是文章页。';
    default: return status >= 500 ? `Jina Reader 那边出错了（HTTP ${status}），稍后再试。` : `网页提取失败（HTTP ${status}）。`;
  }
}

/** 对方页面本身的状态。Jina 对死链也回 200，不拦下来就会导入一篇标题叫「404」的草稿 */
export function explainTargetStatus(status: number): string {
  if (status === 404 || status === 410) return '这个链接打不开了（对方返回 404），检查一下地址对不对。';
  if (status === 401 || status === 403) return '这个页面要登录才看得到，抓不到正文。';
  if (status === 429) return '对方网站觉得访问太频繁，拒绝了这次抓取，等一会儿再试。';
  if (status >= 500) return `对方网站这会儿有问题（HTTP ${status}），稍后再试。`;
  return `对方网站返回了 HTTP ${status}，没有正文可抓。`;
}

/** Jina 转换留下的痕迹：都不是原文写的，不清掉的话读第一遍就得手动删 */
export function tidyReaderMarkdown(markdown: string): string {
  return tidyMarkdown(
    markdown
      // ![Image 12: 原文 alt](src)：编号是 Jina 自己的
      .replace(/!\[Image \d+(?::\s*)?/g, '![')
      // 套在图片外面的链接：公众号里点不了，留图去壳
      .replace(/\[(!\[[^\]]*\]\([^)]*\))\]\([^)]*\)/g, '$1')
      // 只有 ¶ / # 的锚点链接，或空文字链接
      .replace(/^[ \t]*\[[#¶§]?\]\([^)]*\)[ \t]*$/gm, '')
      // 残留的 setext 下划线
      .replace(/^[ \t]*={3,}[ \t]*$/gm, ''),
  );
}

/** 正文开头重复了标题就去掉（标题已经单独写成 # 标题） */
export function dropRepeatedTitle(markdown: string, title: string): string {
  if (!title) return markdown;
  const first = markdown.split('\n', 1)[0] ?? '';
  const heading = /^#{1,2}\s+(.*)$/.exec(first);
  if (heading && heading[1].trim() === title.trim()) return markdown.slice(first.length).replace(/^\n+/, '');
  return markdown;
}

interface ReaderData {
  title?: string;
  url?: string;
  content?: string;
  text?: string;
  byline?: string;
  author?: string;
  publishedTime?: string;
  httpStatus?: number;
}
interface ReaderResponse {
  code?: number;
  data?: ReaderData;
  message?: string;
  readableMessage?: string;
}

const asString = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function parseReaderResponse(body: ReaderResponse | null, url: string): ImportedArticle {
  const data = (body?.data ?? body ?? {}) as ReaderData;
  const status = typeof data.httpStatus === 'number' ? data.httpStatus : 0;
  if (status >= 400) throw new Error(explainTargetStatus(status));
  const title = asString(data.title) || '未命名文章';
  const content = dropRepeatedTitle(tidyReaderMarkdown(asString(data.content) || asString(data.text)), title);
  if (!content) throw new Error(body?.readableMessage || body?.message || '抓回来是空的：这个页面多半要登录才看得到正文。');
  const finalUrl = asString(data.url) || url;
  const byline = asString(data.byline) || asString(data.author);
  return {
    title,
    markdown: composeArticle({ title, url: finalUrl, byline, publishedTime: asString(data.publishedTime) }, content),
    url: finalUrl,
    via: 'reader',
  };
}

/* ---------------- 正文里的图片地址 ---------------- */

function splitDest(inner: string): { dest: string; rest: string } {
  const trimmed = inner.trim();
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    if (close > 0) return { dest: trimmed.slice(1, close), rest: trimmed.slice(close + 1).trim() };
  }
  const space = trimmed.search(/\s/);
  if (space < 0) return { dest: trimmed, rest: '' };
  return { dest: trimmed.slice(0, space), rest: trimmed.slice(space).trim() };
}

/**
 * 逐个走正文里的 Markdown 图片，把地址交给 fn：返回字符串就替换，返回 null 保持原样。
 * 逐字扫描而不是一个正则：维基百科这类地址里常有括号，非贪婪的 \(([^)]*)\) 会截断。
 */
export function mapImageDests(markdown: string, fn: (dest: string) => string | null): string {
  let out = '';
  let i = 0;
  while (i < markdown.length) {
    const bang = markdown.indexOf('![', i);
    if (bang < 0) break;
    const labelEnd = markdown.indexOf(']', bang + 2);
    if (labelEnd < 0) break;
    if (markdown.charCodeAt(labelEnd + 1) !== 0x28 /* ( */) {
      out += markdown.slice(i, labelEnd + 1);
      i = labelEnd + 1;
      continue;
    }
    let depth = 0;
    let j = labelEnd + 1;
    for (; j < markdown.length; j++) {
      const c = markdown[j];
      if (c === '\n') break;
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) break;
    }
    if (depth !== 0 || j >= markdown.length) {
      out += markdown.slice(i, labelEnd + 1);
      i = labelEnd + 1;
      continue;
    }
    const { dest, rest } = splitDest(markdown.slice(labelEnd + 2, j));
    const replaced = fn(dest);
    out += markdown.slice(i, labelEnd + 2) + (replaced ?? dest) + (rest ? ` ${rest}` : '') + ')';
    i = j + 1;
  }
  return out + markdown.slice(i);
}

/** 正文里所有不重复的网络图片，按出现顺序 */
export function remoteImagesIn(markdown: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  mapImageDests(markdown, (dest) => {
    if (/^https?:\/\//i.test(dest) && !seen.has(dest)) {
      seen.add(dest);
      found.push(dest);
    }
    return null;
  });
  return found;
}

/* ---------------- 存进 images/ 时的文件名 ---------------- */

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp',
};
export const extensionForMime = (mime: string) => EXTENSIONS[mime.toLowerCase()] ?? '';

/**
 * 按文章标题给导入的图片起名：images/ 是所有文章共用的一个文件夹，image-1.jpg 迟早撞名。
 * 标题开头的一段让同一篇的图排在一起，一个月后也认得出；taken 防住剩下的重名。
 * 去掉文件名和 Markdown 地址里会出问题的字符（括号、空格、#?% 等）。
 */
export function imageFileName(title: string, index: number, mime: string, taken: Set<string>): string {
  const cut = title
    .replace(/[\\/:*?"<>|()[\]{}#%&?!'`~^$=+,;@]/g, '')
    .replace(/[！？，。：；、“”‘’（）【】《》「」『』…·]/g, '')
    .replace(/[\s\u3000]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 24);
  const lastBreak = cut.lastIndexOf('-');
  const slug = (lastBreak >= 8 ? cut.slice(0, lastBreak) : cut).replace(/[.-]+$/, '') || 'web';
  const ext = extensionForMime(mime) || 'jpg';
  let name = `${slug}-${index}.${ext}`;
  let n = 2;
  while (taken.has(name.toLowerCase())) name = `${slug}-${index}-${n++}.${ext}`;
  taken.add(name.toLowerCase());
  return name;
}

/* ---------------- 图片转存 ---------------- */

/** 单篇最多转存几张：图集页不该悄悄写进两百个文件 */
export const MAX_IMPORT_IMAGES = 60;
/** 单张超过这个就跳过 */
export const MAX_IMPORT_IMAGE_BYTES = 12 * 1024 * 1024;
const CONCURRENCY = 3;

export interface StoreImagesOptions {
  /** 下载一张图 */
  download: (url: string) => Promise<Blob>;
  /** 存起来，返回正文里要写的新地址（images/xxx.jpg 或图床链接） */
  store: (blob: Blob, index: number) => Promise<string>;
  onProgress?: (done: number, total: number) => void;
  /** 只处理这些地址（默认全部网络图片） */
  only?: (src: string) => boolean;
  limit?: number;
}

export interface StoreImagesResult {
  markdown: string;
  saved: number;
  /** 没存下来（下载失败、太大、超过张数上限）、正文里还是原地址的 */
  missed: number;
  firstError?: string;
}

/** 正文里的网络图片 3 张并发下载、存好，换成新地址；失败的保留原地址，不拦住整篇导入 */
export async function storeImages(markdown: string, options: StoreImagesOptions): Promise<StoreImagesResult> {
  const targets = remoteImagesIn(markdown).filter((src) => options.only?.(src) ?? true);
  const batch = targets.slice(0, options.limit ?? MAX_IMPORT_IMAGES);
  let missed = targets.length - batch.length;
  let firstError: string | undefined;
  const stored = new Map<string, string>();
  let done = 0;
  let cursor = 0;
  options.onProgress?.(0, batch.length);
  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= batch.length) return;
      const src = batch[index];
      try {
        const blob = await options.download(src);
        if (blob.size > MAX_IMPORT_IMAGE_BYTES) throw new Error('图片超过 12MB，跳过');
        stored.set(src, await options.store(blob, index + 1));
      } catch (error) {
        missed++;
        firstError ??= error instanceof Error ? error.message : String(error);
      }
      options.onProgress?.(++done, batch.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
  return { markdown: mapImageDests(markdown, (dest) => stored.get(dest) ?? null), saved: stored.size, missed, firstError };
}

/* ---------------- 旧接口：Agent 新加的网络图片转存到 PicGo ---------------- */

export interface RehostOptions {
  download: (url: string) => Promise<Blob>;
  upload: (blob: Blob) => Promise<string>;
  prepare?: (blob: Blob) => Promise<Blob>;
  onProgress?: (done: number, total: number) => void;
  only?: (src: string) => boolean;
  /** 也处理嵌在正文里的 data:image（Base64）图片；download 要能解开它 */
  acceptData?: boolean;
}

export interface RehostResult {
  markdown: string;
  uploaded: number;
  failed: number;
  firstError?: string;
}

/** 正文里的网络图片逐张下载并传到图床，换成图床链接；失败的保留原地址 */
export async function rehostImages(markdown: string, options: RehostOptions): Promise<RehostResult> {
  const sources = [...new Set(findArticleImages(markdown).map((image) => image.src).filter((src) => (/^https?:\/\//i.test(src) || (options.acceptData && /^data:image\//i.test(src))) && (options.only?.(src) ?? true)))];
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
  let next = markdown;
  const images = findArticleImages(next).filter((image) => mapped.has(image.src)).reverse();
  for (const image of images) next = replaceArticleImage(next, image, mapped.get(image.src)!);
  return { markdown: next, uploaded: mapped.size, failed, firstError };
}
