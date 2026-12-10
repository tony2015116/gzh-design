/**
 * 把图片文件传到 PicGo 图床（设置里填了「图库用的图床配置名」就传到那套），记进图库。
 * 动图原样上传（重新编码会变成静态图）；其他图片和粘贴到正文时一样，超了预算才压缩。
 */
import { uploadGalleryBlob } from '../../services/imageUpload';
import { prepareImage } from '../../services/imagePrepare';
import { addItems, changeGallery, kindOf, nameFromFile, type GalleryItem, type NewGalleryItem } from './galleryStore';

async function sizeOf(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return {};
  }
}

export interface GalleryUploadResult {
  added: GalleryItem[];
  existed: number;
  failed: Array<{ name: string; reason: string }>;
}

export async function uploadToGallery(
  files: File[],
  group: string,
  onProgress?: (done: number, total: number) => void,
  deps: { upload?: (blob: Blob) => Promise<string>; prepare?: (blob: Blob) => Promise<Blob> } = {},
): Promise<GalleryUploadResult> {
  const upload = deps.upload ?? uploadGalleryBlob;
  const prepare = deps.prepare ?? prepareImage;
  const fresh: NewGalleryItem[] = [];
  const failed: GalleryUploadResult['failed'] = [];
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    onProgress?.(index, files.length);
    try {
      const kind = kindOf(file.name, file.type);
      let blob: Blob = file;
      if (kind !== 'gif') {
        try { blob = await prepare(file); } catch { /* 解不开就原样交给 PicGo */ }
      }
      const size = await sizeOf(blob);
      const url = await upload(blob);
      fresh.push({ url, name: nameFromFile(file.name), group, kind, bytes: blob.size, ...size });
    } catch (error) {
      failed.push({ name: file.name || `第 ${index + 1} 张`, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  onProgress?.(files.length, files.length);
  let added: GalleryItem[] = [];
  let existed = 0;
  if (fresh.length) {
    changeGallery((items) => {
      const result = addItems(items, fresh);
      added = result.added;
      existed = result.existed;
      return result.items;
    });
  }
  return { added, existed, failed };
}
