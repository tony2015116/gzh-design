/**
 * 粘贴 / 拖入的图片进正文前的处理：能不动就不动。
 *
 * 以前一律缩到 1000px、转 JPEG 0.80~0.85。公众号正文在手机上约 677pt 宽，
 * 主流手机是 3 倍屏，一张通栏图要接近 2000px 才算清楚；公众号收图后还会再压一次。
 * 三次有损叠在一起，截图里的小字就糊了。
 *
 * 现在的规则：
 * - 尺寸和体积都在预算内，原样使用，一个字节都不改；
 * - 超了先缩尺寸（长边 1920px），再考虑降质量；
 * - PNG（截图居多，文字边缘锐利）尽量保持 PNG，实在超预算才转 JPEG。
 */

/** 长边上限：3 倍屏上的通栏图够用，再大只会撑大剪贴板 */
export const MAX_IMAGE_DIM = 1920;
/** 单张体积预算（原始字节）。转成 Base64 还要再大三分之一，十几张图粘贴就会卡 */
export const MAX_IMAGE_BYTES = 1.8 * 1024 * 1024;
/** 缩到这个长边还超预算，就不再缩了，交给 JPEG 质量 */
const MIN_DIM = 800;

const PASSTHROUGH_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface ImageFacts {
  width: number;
  height: number;
  bytes: number;
  mime: string;
}

/** 不需要重新编码就能直接用 */
export function canUseOriginal(facts: ImageFacts): boolean {
  return PASSTHROUGH_TYPES.has(facts.mime)
    && Math.max(facts.width, facts.height) <= MAX_IMAGE_DIM
    && facts.bytes <= MAX_IMAGE_BYTES;
}

/** 按长边上限等比缩放后的尺寸 */
export function fitWithin(width: number, height: number, maxDim = MAX_IMAGE_DIM): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxDim) return { width, height };
  const scale = maxDim / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** 依次尝试的编码方式：先保格式，再逐步降质量 */
export function encodingLadder(mime: string): Array<{ type: string; quality?: number }> {
  const steps: Array<{ type: string; quality?: number }> = [];
  if (mime === 'image/png') steps.push({ type: 'image/png' });
  steps.push({ type: 'image/jpeg', quality: 0.92 }, { type: 'image/jpeg', quality: 0.85 });
  return steps;
}

function decode(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('无法解析图片')); };
    img.src = url;
  });
}

function encode(img: HTMLImageElement, width: number, height: number, type: string, quality?: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas context 创建失败'));
  if (type === 'image/jpeg') {
    // JPEG 没有透明通道，透明处铺白
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('图片压缩失败'))), type, quality);
  });
}

/** 返回可以直接放进正文或交给图床的图片 */
export async function prepareImage(file: Blob): Promise<Blob> {
  // 动图一旦经过 canvas 就只剩第一帧，原样交给图床
  if (file.type === 'image/gif') return file;
  const img = await decode(file);
  const facts = { width: img.naturalWidth, height: img.naturalHeight, bytes: file.size, mime: file.type };
  if (canUseOriginal(facts)) return file;

  let size = fitWithin(facts.width, facts.height);
  let smallest: Blob | null = null;
  for (;;) {
    for (const step of encodingLadder(facts.mime)) {
      const blob = await encode(img, size.width, size.height, step.type, step.quality);
      if (blob.size <= MAX_IMAGE_BYTES) return blob;
      if (!smallest || blob.size < smallest.size) smallest = blob;
    }
    const longest = Math.max(size.width, size.height);
    if (longest <= MIN_DIM) return smallest!;
    size = fitWithin(size.width, size.height, Math.max(MIN_DIM, Math.round(longest * 0.8)));
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
}
