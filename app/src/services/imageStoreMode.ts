/**
 * 文章配图怎么存（桌面版）：
 * - local（默认）：插图先存进本机 images/，正文写本机路径；复制、导出图床版时才传到 PicGo。
 * - picgo：插图就传到 PicGo，正文直接是图床链接（以前的做法）；PicGo 没开时先存本机，连上后自动补传。
 *
 * 本机原图怎么存：
 * - auto（默认）：太大的照片自动压缩，规则见 imagePrepare.ts 的 localSizing；
 * - original：原样保存。
 *
 * 网页版没有本机文件夹，始终走 PicGo。
 */
export type ImageStoreMode = 'local' | 'picgo';
export type LocalCompress = 'auto' | 'original';

const MODE_KEY = 'luobo_image_store_mode';
const COMPRESS_KEY = 'luobo_image_local_compress';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
const storage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadImageStoreMode(store: Storage | null = storage()): ImageStoreMode {
  try { return store?.getItem(MODE_KEY) === 'picgo' ? 'picgo' : 'local'; } catch { return 'local'; }
}

export function saveImageStoreMode(mode: ImageStoreMode, store: Storage | null = storage()) {
  try { store?.setItem(MODE_KEY, mode); } catch { /* 存不下就只在本次生效 */ }
}

export function loadLocalCompress(store: Storage | null = storage()): LocalCompress {
  try { return store?.getItem(COMPRESS_KEY) === 'original' ? 'original' : 'auto'; } catch { return 'auto'; }
}

export function saveLocalCompress(value: LocalCompress, store: Storage | null = storage()) {
  try { store?.setItem(COMPRESS_KEY, value); } catch { /* 存不下就只在本次生效 */ }
}
