/**
 * 从链接导入的流程编排：取网页 → 转 Markdown → 图片存进本机 images/（或传到 PicGo）。
 * 纯转换逻辑在 importFromUrl.ts / wechatToMarkdown.ts。
 */
import { getWechatBridge, sniffMime, unwrap, type DesktopWebBridge } from '../../services/wechatDraft';
import { storeArticleImage } from '../../services/articleImageStore';
import { prepareImage } from '../../services/imagePrepare';
import { getLocalImagesBridge, listLocalImages, saveLocalImage } from '../images/localImages';
import {
  READER_REQUEST_TIMEOUT,
  explainReaderStatus,
  extensionForMime,
  extractWechatArticle,
  imageFileName,
  isWechatArticle,
  normalizeUrl,
  parseReaderResponse,
  readerRequest,
  storeImages,
  type ImportedArticle,
} from './importFromUrl';

const webBridge = (): DesktopWebBridge | null => (typeof window !== 'undefined' ? window.gzhDesktop?.web ?? null : null);

export const canImportWechat = () => Boolean(webBridge());
/** 能下载别的网站的图片（桌面版） */
export const canDownloadImages = () => Boolean(getWechatBridge()?.fetchImage);
/** 能存进本机 images/ 文件夹（桌面版） */
export const canSaveLocalImages = () => canDownloadImages() && Boolean(getLocalImagesBridge());

/** 图片怎么处理：存进本机 images/、传到 PicGo 图床、保留原链接 */
export type ImageMode = 'local' | 'picgo' | 'keep';

const MODE_KEY = 'luobo_import_image_mode';
const SNIFF_KEY = 'luobo_import_sniff_scheme';

/** 记住上次的选择；默认存本机（桌面版），网页版只能保留原链接 */
export function getImportImageMode(): ImageMode {
  let saved: string | null = null;
  try { saved = localStorage.getItem(MODE_KEY); } catch { /* 读不到就用默认 */ }
  if (saved === 'picgo' && canDownloadImages()) return 'picgo';
  if (saved === 'keep') return 'keep';
  return canSaveLocalImages() ? 'local' : 'keep';
}
export function setImportImageMode(mode: ImageMode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* 记不住也不影响这次 */ }
}
/** 「顺带扒成方案」默认不开：它会改掉当前的排版 */
export function getImportSniff(): boolean {
  try { return localStorage.getItem(SNIFF_KEY) === 'on'; } catch { return false; }
}
export function setImportSniff(on: boolean) {
  try { localStorage.setItem(SNIFF_KEY, on ? 'on' : 'off'); } catch { /* 同上 */ }
}

export type ImportStatus = { step: 'fetch' } | { step: 'images'; done: number; total: number; mode: ImageMode };

export interface UrlImportResult extends ImportedArticle {
  images: { mode: ImageMode; saved: number; missed: number; firstError?: string };
}

async function fetchReader(url: string): Promise<ImportedArticle> {
  const { url: endpoint, init } = readerRequest(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READER_REQUEST_TIMEOUT);
  let response: Response;
  try {
    response = await fetch(endpoint, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) throw new Error('抓取超时了，这个页面可能加载太慢。');
    throw new Error('连不上网页提取服务（r.jina.ai），请检查网络。');
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (!response.ok) {
    let message = '';
    try { message = JSON.parse(text)?.readableMessage || ''; } catch { /* 不是 JSON */ }
    throw new Error(message || explainReaderStatus(response.status));
  }
  let body: Parameters<typeof parseReaderResponse>[0];
  try {
    body = JSON.parse(text);
  } catch {
    // Jina 偶尔回纯文本：前面几行 Title: / URL Source: 之类，再是 Markdown Content:
    const at = text.search(/^Markdown Content:\s*$/m);
    const head = at >= 0 ? text.slice(0, at) : '';
    const field = (name: string) => new RegExp(`^${name}:\\s*(.*)$`, 'm').exec(head)?.[1]?.trim() ?? '';
    body = { data: { title: field('Title'), url: field('URL Source'), publishedTime: field('Published Time'), content: at >= 0 ? text.slice(at).replace(/^Markdown Content:\s*\n/, '') : text } };
  }
  return parseReaderResponse(body, url);
}

async function fetchArticle(url: string): Promise<ImportedArticle> {
  if (isWechatArticle(url)) {
    const bridge = webBridge();
    if (!bridge) throw new Error('公众号文章只能在桌面版里导入（网页版受浏览器限制取不到）。');
    const page = await unwrap(bridge.fetchPage(url));
    const doc = new DOMParser().parseFromString(page.html, 'text/html');
    return extractWechatArticle(doc, page.url, page.html);
  }
  return fetchReader(url);
}

export async function importFromUrl(input: string, options: { images: ImageMode; onStatus?: (status: ImportStatus) => void }): Promise<UrlImportResult> {
  const url = normalizeUrl(input);
  options.onStatus?.({ step: 'fetch' });
  const article = await fetchArticle(url);

  const bridge = getWechatBridge();
  const mode: ImageMode = options.images === 'local' && !canSaveLocalImages() ? 'keep' : options.images === 'picgo' && !bridge?.fetchImage ? 'keep' : options.images;
  if (mode === 'keep' || !bridge?.fetchImage) {
    return { ...article, images: { mode: 'keep', saved: 0, missed: 0 } };
  }

  const download = async (src: string) => {
    const { bytes, mime } = await unwrap(bridge.fetchImage(src));
    return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || mime });
  };
  // 已经在 images/ 里的文件名，这次导入不能覆盖它们
  const taken = mode === 'local' ? new Set((await listLocalImages().catch(() => [] as string[])).map((name) => name.toLowerCase())) : new Set<string>();
  const store = mode === 'local'
    ? async (blob: Blob, index: number) => {
      // 原样存，不重新压缩：推草稿时会再按公众号的要求处理，压两次只会更糊
      if (!extensionForMime(blob.type)) throw new Error(`不支持的图片格式${blob.type ? `：${blob.type}` : ''}`);
      return saveLocalImage(imageFileName(article.title, index, blob.type, taken), blob);
    }
    : async (blob: Blob) => storeArticleImage(blob.type === 'image/gif' ? blob : await prepareImage(blob).catch(() => blob));

  const stored = await storeImages(article.markdown, {
    download,
    store,
    onProgress: (done, total) => options.onStatus?.({ step: 'images', done, total, mode }),
  });
  return {
    ...article,
    markdown: stored.markdown,
    images: { mode, saved: stored.saved, missed: stored.missed, firstError: stored.firstError },
  };
}
