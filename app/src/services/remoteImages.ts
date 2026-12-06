/**
 * 外链图片转内嵌（data URI），用在复制到公众号和导出图片之前。
 *
 * 粘贴到公众号时，后台会自己去抓正文里的 https 图片再转存。大多数图床没问题，
 * 但只要有一家开了防盗链，公众号抓不到，粘进去就是一排裂图，往往发布后才发现。
 * 导出长图更严格：html-to-image 只能画出同源或允许跨域的图，外链图常常直接是空白。
 *
 * 页面里读不到跨域图片的字节；桌面版由主进程下载（不受同源策略限制，也不带 Referer），
 * 再转成 data URI。下载不到的保持原样：内嵌只是提高成功率，一张图失败不该拦住整篇复制。
 *
 * 复制走的是浏览器选区 + execCommand('copy')，中间不能 await 网络，否则会丢掉
 * 用户点击带来的剪贴板权限。所以图片在正文变化后就在后台预取（warmRemoteImages），
 * 复制时只用已经取好的（inlineCachedImages），没取到的这次原样复制、下次就有了。
 */
import { getWechatBridge, sniffMime, unwrap } from './wechatDraft';
import { blobToDataUrl, prepareImage } from './imagePrepare';

/** 已经在公众号图床上的图，粘回去本来就能用 */
export function isWechatCdn(src: string): boolean {
  return /^https?:\/\/mmbiz\.(qpic|qlogo)\.cn\//i.test(src);
}

/** 需要内嵌的外链图 */
export function needsInline(src: string | null | undefined): src is string {
  return Boolean(src) && /^https?:\/\//i.test(src!) && !isWechatCdn(src!);
}

/** 只内嵌这几种：动图转静态会丢动画，SVG 公众号本来就不认，都保持原样 */
const INLINE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** src → data URI；null 表示取过但取不到（不再重试，避免每次复制都打一遍网络） */
const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

export function isRemoteInlineAvailable(): boolean {
  return Boolean(getWechatBridge()?.fetchImage);
}

async function fetchAsDataUrl(src: string): Promise<string | null> {
  const bridge = getWechatBridge();
  if (!bridge?.fetchImage) return null;
  try {
    const { bytes, mime } = await unwrap(bridge.fetchImage(src));
    const type = sniffMime(bytes) || mime;
    if (!INLINE_TYPES.has(type)) return null;
    const prepared = await prepareImage(new Blob([bytes as BlobPart], { type }));
    return await blobToDataUrl(prepared);
  } catch {
    return null;
  }
}

export function loadRemoteImage(src: string): Promise<string | null> {
  if (cache.has(src)) return Promise.resolve(cache.get(src)!);
  let pending = inflight.get(src);
  if (!pending) {
    pending = fetchAsDataUrl(src).then((dataUrl) => {
      cache.set(src, dataUrl);
      inflight.delete(src);
      return dataUrl;
    });
    inflight.set(src, pending);
  }
  return pending;
}

/** 后台预取一批图片；桌面版以外什么都不做 */
export function warmRemoteImages(sources: Iterable<string>): Promise<void> {
  if (!isRemoteInlineAvailable()) return Promise.resolve();
  const jobs = [...new Set(sources)].filter(needsInline).map((src) => loadRemoteImage(src));
  return Promise.all(jobs).then(() => undefined);
}

export function collectImageSources(root: ParentNode): string[] {
  return [...root.querySelectorAll<HTMLImageElement>('img')]
    .map((image) => image.getAttribute('src'))
    .filter(needsInline);
}

/**
 * 把 root（复制用的副本）里已经取好的外链图换成 data URI，同步完成。
 * 返回换了几张、还有几张没取到（顺手开始取，下次复制就能用上）。
 */
export function inlineCachedImages(root: ParentNode): { inlined: number; pending: number } {
  let inlined = 0;
  let pending = 0;
  root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    const src = image.getAttribute('src');
    if (!needsInline(src)) return;
    const dataUrl = cache.get(src);
    if (dataUrl) {
      image.setAttribute('src', dataUrl);
      image.removeAttribute('srcset');
      inlined++;
    } else if (dataUrl === undefined && isRemoteInlineAvailable()) {
      pending++;
      void loadRemoteImage(src);
    }
  });
  return { inlined, pending };
}

/**
 * 导出图片时临时把预览里的外链图换成 data URI，跑完 run 再换回去。
 * 导出本来就是异步的，这里可以等图片取完。
 */
export async function withInlinedImages<T>(root: HTMLElement, run: () => Promise<T>): Promise<T> {
  if (!isRemoteInlineAvailable()) return run();
  const images = [...root.querySelectorAll<HTMLImageElement>('img')].filter((image) => needsInline(image.getAttribute('src')));
  if (!images.length) return run();
  await warmRemoteImages(images.map((image) => image.getAttribute('src')!));
  const swapped: Array<[HTMLImageElement, string]> = [];
  images.forEach((image) => {
    const src = image.getAttribute('src')!;
    const dataUrl = cache.get(src);
    if (!dataUrl) return;
    swapped.push([image, src]);
    image.setAttribute('src', dataUrl);
  });
  await Promise.all(swapped.map(([image]) => image.decode().catch(() => undefined)));
  try {
    return await run();
  } finally {
    swapped.forEach(([image, src]) => image.setAttribute('src', src));
  }
}
