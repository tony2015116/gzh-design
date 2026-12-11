// 单独上传的封面：和正文配图一样压缩后传到 PicGo 图床，文章里只记链接。
// 图床没连上时退回本机 data: 图片，推送照样能用，下次打开推送窗口再补传。
import { prepareImage } from '../../services/imagePrepare';
import { uploadImageBlob } from '../../services/imageUpload';
import { dataUrlToBlob, isEmbeddedImage } from '../images/uploadEmbedded';

export interface CoverDeps {
  prepare?: (blob: Blob) => Promise<Blob>;
  upload?: (blob: Blob) => Promise<string>;
}

export type HostedCover =
  | { ok: true; url: string }
  | { ok: false; reason: string };

/** 把封面传到图床；本机图片（File 或 data: 地址）都行 */
export async function hostCover(source: Blob | string, deps: CoverDeps = {}): Promise<HostedCover> {
  const prepare = deps.prepare ?? prepareImage;
  const upload = deps.upload ?? uploadImageBlob;
  try {
    const blob = typeof source === 'string' ? dataUrlToBlob(source) : source;
    const url = await upload(await prepare(blob));
    return { ok: true, url };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** 以前存成本机 data: 图片的封面，需要补传到图床 */
export const needsHosting = (cover: string | undefined): cover is string => Boolean(cover && isEmbeddedImage(cover));

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
