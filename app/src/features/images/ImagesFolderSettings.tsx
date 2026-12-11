import { useEffect, useState } from 'react';
import { FolderOpen, FolderSync, RotateCcw } from 'lucide-react';
import { getLocalImagesBridge, imagesFolder, type ImagesInfo } from './localImages';

/** 设置里的「本机图片文件夹」：从链接导入的图片存在这里（只在桌面版显示） */
export function ImagesFolderSettings() {
  const available = Boolean(getLocalImagesBridge());
  const [info, setInfo] = useState<ImagesInfo | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (available) imagesFolder.info().then(setInfo).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [available]);

  if (!available) return null;
  const run = (job: () => Promise<ImagesInfo | null | void>) => async () => {
    setError('');
    try {
      const next = await job();
      if (next) setInfo(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const button = 'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50';

  return (
    <div className="mt-5 space-y-2 border-t border-gray-100 pt-4">
      <p className="text-[13px] font-medium text-gray-700">本机图片文件夹</p>
      <p className="text-[11px] leading-5 text-gray-400">
        {info?.workspace
          ? '「从链接导入」时，文章里的图片存在工作区的 images 文件夹里，正文写成 images/文件名。它跟着工作区走，换工作区就换了位置。'
          : '「从链接导入」时，文章里的图片存在这里，正文写成 images/文件名。换了位置后，原来那些图片要自己搬过去，否则正文里找不到。'}
      </p>
      <p className="break-all rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-600" title={info?.dir}>
        {info?.dir ?? '…'}{info?.custom || info?.workspace ? '' : '（默认位置）'}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={run(() => imagesFolder.open())}><FolderOpen className="h-3.5 w-3.5" />打开文件夹</button>
        {!info?.workspace && <button type="button" className={button} onClick={run(() => imagesFolder.choose())}><FolderSync className="h-3.5 w-3.5" />换个位置</button>}
        {info?.custom && !info?.workspace && <button type="button" className={button} onClick={run(() => imagesFolder.reset())}><RotateCcw className="h-3.5 w-3.5" />恢复默认位置</button>}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
