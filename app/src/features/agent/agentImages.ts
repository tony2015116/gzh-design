/**
 * agent 往文章里放的网络图片（比如维基共享资源、Unsplash 上的图）只是一个外链：
 * 图还在别人的服务器上，随时可能失效或被防盗链挡住。写回编辑器之前，把**这一轮新加的**
 * 网络图片下载下来、传到作者自己的 PicGo 图床，换成图床地址。
 *
 * - 原来就有的图不动，只处理这一轮新出现的地址；
 * - 公众号自己图床（mmbiz）上的图不用转；
 * - 下载走桌面端（不受跨域限制）；PicGo 没开或某张失败，保留原地址，不拦着写回。
 */
import { findArticleImages } from '../images/imageReferences';
import { rehostImages } from '../import/importFromUrl';
import { isWechatCdn } from '../../services/remoteImages';
import { uploadImageBlob } from '../../services/imageUpload';
import { prepareImage } from '../../services/imagePrepare';
import { getWechatBridge, sniffMime, unwrap } from '../../services/wechatDraft';

const isWebImage = (src: string) => /^https?:\/\//i.test(src) && !isWechatCdn(src);

/** 这一轮新加的网络图片地址（发出去的正文里没有、改完的正文里有） */
export function newWebImages(before: string, after: string): string[] {
  const old = new Set(findArticleImages(before).map((image) => image.src));
  return [...new Set(findArticleImages(after).map((image) => image.src).filter((src) => isWebImage(src) && !old.has(src)))];
}

export interface AgentImageResult {
  markdown: string;
  /** 这一轮新加的网络图片数 */
  found: number;
  uploaded: number;
  failed: number;
  firstError?: string;
}

/** 把新加的网络图片转存到 PicGo；没有新图、或者不在桌面版就原样返回 */
export async function rehostAgentImages(before: string, after: string, onProgress?: (done: number, total: number) => void): Promise<AgentImageResult> {
  const fresh = new Set(newWebImages(before, after));
  const bridge = getWechatBridge();
  if (!fresh.size || !bridge?.fetchImage) return { markdown: after, found: fresh.size, uploaded: 0, failed: 0 };
  const result = await rehostImages(after, {
    only: (src) => fresh.has(src),
    download: async (src) => {
      const { bytes, mime } = await unwrap(bridge.fetchImage(src));
      return new Blob([bytes as BlobPart], { type: sniffMime(bytes) || mime });
    },
    prepare: prepareImage,
    upload: uploadImageBlob,
    onProgress,
  });
  return { ...result, found: fresh.size };
}
