/**
 * 选了「插入时同时传到图床」时：PicGo 没开时先存进本机 images/ 的文章配图（见 services/articleImageStore），PicGo 能用了以后自动传上去。
 * 选了「先存在本机」（默认）时什么都不做：本机路径就是正文的样子。
 *
 * - 当前文章里有待同步的图时，每 20 秒（以及切回窗口时）敲一下 PicGo 的心跳接口；
 * - 在线就逐张上传，把正文里的 images/xxx 换成图床链接（只换地址，别的字不动；images/ 里的原图留着）；
 * - PicGo 在线但上传失败（比如图床 Token 失效）时提示一次，2 分钟后再试，不刷屏。
 */
import { useEffect, useRef } from 'react';
import { checkPicgoConfig, loadPicgoConfig, uploadImageBlob } from '../../services/imageUpload';
import { pendingImagesIn, removePendingImages, LOCAL_FALLBACK_EVENT } from '../../services/articleImageStore';
import { prepareImage } from '../../services/imagePrepare';
import { loadImageStoreMode } from '../../services/imageStoreMode';
import { readLocalImage } from './localImages';
import { uploadLocalImages } from './uploadEmbedded';

type Notify = (kind: 'success' | 'error' | 'info', title: string, message?: string) => void;

export interface SyncDeps {
  online?: () => Promise<boolean>;
  read?: (src: string) => Promise<Blob>;
  upload?: (blob: Blob) => Promise<string>;
}

export interface SyncResult {
  markdown: string;
  uploaded: number;
  /** 已经传上去的本机地址 */
  done: string[];
  failed: string[];
}

/** 把正文里待同步的图传到 PicGo；PicGo 不在线时什么都不做 */
export async function syncPendingImages(markdown: string, deps: SyncDeps = {}): Promise<SyncResult | null> {
  const pending = pendingImagesIn(markdown);
  if (!pending.length) return null;
  const online = deps.online ?? (async () => { try { await checkPicgoConfig(loadPicgoConfig()); return true; } catch { return false; } });
  if (!(await online())) return null;
  const wanted = new Set(pending);
  const read = deps.read ?? (async (src: string) => { const blob = await readLocalImage(src); return blob.type === 'image/gif' ? blob : prepareImage(blob).catch(() => blob); });
  const result = await uploadLocalImages(markdown, (src) => wanted.has(src), read, deps.upload ?? uploadImageBlob);
  const done = pending.filter((src) => !result.markdown.includes(src));
  removePendingImages(done);
  return { markdown: result.markdown, uploaded: result.uploaded, done, failed: result.failed };
}

const POLL_MS = 20_000;
const BACKOFF_MS = 120_000;

export function usePicgoSync({ markdown, getLatest, apply, notify }: {
  markdown: string;
  getLatest: () => string;
  /** 把同步后的正文写回编辑器（正文在同步期间被改过时不会调用） */
  apply: (next: string) => void;
  notify: Notify;
}) {
  const busy = useRef(false);
  const retryAt = useRef(0);
  const warned = useRef(false);
  const told = useRef(false);
  // 选了「先存在本机」就不自动把正文里的本机路径换成图床链接；待同步的图留着，换回「插入时同时传到图床」再传
  const hasPending = loadImageStoreMode() === 'picgo' && pendingImagesIn(markdown).length > 0;

  // 有图存到本机时提示一次
  useEffect(() => {
    const onLocal = (event: Event) => {
      if (told.current) return;
      told.current = true;
      const reason = (event as CustomEvent<{ reason?: string }>).detail?.reason ?? '';
      notify('info', '图片先存在本机 images 文件夹', `PicGo 暂时用不了，打开 PicGo 后会自动传到图床并换成链接。${reason ? `\n${reason}` : ''}`);
    };
    window.addEventListener(LOCAL_FALLBACK_EVENT, onLocal);
    return () => window.removeEventListener(LOCAL_FALLBACK_EVENT, onLocal);
  }, [notify]);

  useEffect(() => {
    if (!hasPending) return;
    const tick = async () => {
      if (busy.current || Date.now() < retryAt.current) return;
      busy.current = true;
      try {
        const source = getLatest();
        const result = await syncPendingImages(source);
        if (!result) return;
        if (result.uploaded && getLatest() === source) {
          apply(result.markdown);
          told.current = false;
          notify('success', `已把 ${result.uploaded} 张本机图片同步到 PicGo 图床`, '正文里的地址已换成图床链接，images 文件夹里的原图还在。');
        }
        if (result.failed.length) {
          retryAt.current = Date.now() + BACKOFF_MS;
          if (!warned.current) {
            warned.current = true;
            notify('error', `${result.failed.length} 张图片同步到 PicGo 失败`, `PicGo 打开了，但上传没成功，2 分钟后会再试。请在 PicGo 里看看图床设置（比如 Token 是否失效）。\n${result.failed[0]}`);
          }
        } else {
          warned.current = false;
        }
      } finally {
        busy.current = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    const onFocus = () => void tick();
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [hasPending, getLatest, apply, notify]);
}
