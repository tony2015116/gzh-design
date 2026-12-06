/** 从链接导入的流程编排：取网页 → 转 Markdown → 图片转存到 PicGo。纯转换逻辑在 importFromUrl.ts。 */
import { getWechatBridge, sniffMime, unwrap, type DesktopWebBridge } from '../../services/wechatDraft';
import { uploadImageBlob } from '../../services/imageUpload';
import { prepareImage } from '../../services/imagePrepare';
import {
  READER_ENDPOINT,
  extractWechatArticle,
  isWechatArticle,
  normalizeUrl,
  parseReaderResponse,
  rehostImages,
  type ImportedArticle,
} from './importFromUrl';

const webBridge = (): DesktopWebBridge | null => (typeof window !== 'undefined' ? window.gzhDesktop?.web ?? null : null);

export const canImportWechat = () => Boolean(webBridge());
export const canRehostImages = () => Boolean(getWechatBridge()?.fetchImage);

export type ImportStatus = { step: 'fetch' } | { step: 'images'; done: number; total: number };

export interface UrlImportResult extends ImportedArticle {
  images: { uploaded: number; failed: number; firstError?: string; skipped: boolean };
}

async function fetchArticle(url: string): Promise<ImportedArticle> {
  if (isWechatArticle(url)) {
    const bridge = webBridge();
    if (!bridge) throw new Error('公众号文章只能在桌面版里导入（网页版受浏览器限制取不到）。');
    const page = await unwrap(bridge.fetchPage(url));
    const doc = new DOMParser().parseFromString(page.html, 'text/html');
    return extractWechatArticle(doc, page.url);
  }
  let response: Response;
  try {
    response = await fetch(READER_ENDPOINT + url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('连不上网页提取服务（r.jina.ai），请检查网络。');
  }
  if (response.status === 429) throw new Error('网页提取服务请求太频繁（每分钟 20 次），稍等一分钟再试。');
  const body = await response.json().catch(() => null);
  if (!response.ok && !body?.data?.content) {
    throw new Error(body?.readableMessage || body?.message || `网页提取失败（HTTP ${response.status}）。登录墙、付费墙后面的页面取不到。`);
  }
  return parseReaderResponse(body, url);
}

export async function importFromUrl(input: string, options: { rehost: boolean; onStatus?: (status: ImportStatus) => void }): Promise<UrlImportResult> {
  const url = normalizeUrl(input);
  options.onStatus?.({ step: 'fetch' });
  const article = await fetchArticle(url);

  const bridge = getWechatBridge();
  if (!options.rehost || !bridge?.fetchImage) {
    return { ...article, images: { uploaded: 0, failed: 0, skipped: true } };
  }
  const rehosted = await rehostImages(article.markdown, {
    download: async (src) => {
      const { bytes, mime } = await unwrap(bridge.fetchImage(src));
      return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || mime });
    },
    prepare: prepareImage,
    upload: uploadImageBlob,
    onProgress: (done, total) => options.onStatus?.({ step: 'images', done, total }),
  });
  return {
    ...article,
    markdown: rehosted.markdown,
    images: { uploaded: rehosted.uploaded, failed: rehosted.failed, firstError: rehosted.firstError, skipped: false },
  };
}
