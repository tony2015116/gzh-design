/**
 * agent 往文章里放的图片，写回编辑器之前转存到作者自己的 PicGo 图床：
 *
 * - 网络图片（维基共享资源、Unsplash 上的图）只是外链，随时可能失效或被防盗链挡住；
 * - 嵌在正文里的 Base64 图片（比如 Codex 自己画的图）动辄几 MB，公众号不一定显示，
 *   也会把编辑器的本机缓存撑满。
 *
 * 只处理**这一轮新加的**图片，原来就有的不动；公众号自己图床（mmbiz）上的图不用转。
 * 下载走桌面端（不受跨域限制）；PicGo 没开或某张失败，保留原地址，不拦着写回。
 */
import { findArticleImages } from '../images/imageReferences';
import { rehostImages } from '../import/importFromUrl';
import { isWechatCdn } from '../../services/remoteImages';
import { storeArticleImage } from '../../services/articleImageStore';
import { prepareImage } from '../../services/imagePrepare';
import { getWechatBridge, sniffMime, unwrap } from '../../services/wechatDraft';

const isWebImage = (src: string) => /^https?:\/\//i.test(src) && !isWechatCdn(src);
const isDataImage = (src: string) => /^data:image\//i.test(src);

/** 这一轮新加的、需要转存的图片地址（发出去的正文里没有、改完的正文里有） */
export function newAgentImages(before: string, after: string): string[] {
  const old = new Set(findArticleImages(before).map((image) => image.src));
  return [...new Set(findArticleImages(after).map((image) => image.src).filter((src) => (isWebImage(src) || isDataImage(src)) && !old.has(src)))];
}

/** 解开 data:image/...;base64,... 地址 */
export function dataUrlToBlob(src: string): Blob {
  const match = /^data:([^;,]+)?((?:;[^;,]*)*?),(.*)$/is.exec(src.trim());
  if (!match) throw new Error('图片地址不是有效的 data: 地址');
  const mime = match[1] || 'image/png';
  const payload = match[3];
  if (!/;base64/i.test(match[2])) return new Blob([decodeURIComponent(payload)], { type: mime });
  const binary = atob(payload.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

export interface AgentImageResult {
  markdown: string;
  /** 这一轮新加的图片数 */
  found: number;
  uploaded: number;
  failed: number;
  firstError?: string;
}

/** 把新加的图片转存到 PicGo；没有新图就原样返回。网页版只能处理 Base64 图片 */
export async function rehostAgentImages(before: string, after: string, onProgress?: (done: number, total: number) => void): Promise<AgentImageResult> {
  const fresh = new Set(newAgentImages(before, after));
  const bridge = getWechatBridge();
  if (!fresh.size) return { markdown: after, found: 0, uploaded: 0, failed: 0 };
  const result = await rehostImages(after, {
    only: (src) => fresh.has(src) && (isDataImage(src) || Boolean(bridge?.fetchImage)),
    acceptData: true,
    download: async (src) => {
      if (isDataImage(src)) return dataUrlToBlob(src);
      const { bytes, mime } = await unwrap(bridge!.fetchImage(src));
      return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || mime });
    },
    prepare: prepareImage,
    upload: (blob) => storeArticleImage(blob),
    onProgress,
  });
  return { ...result, found: fresh.size };
}
