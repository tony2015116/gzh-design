import { errorMessage } from '../../core/errors';
import { Download, Image as ImageIcon, Layers, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { generateLongImage, generateSlicedImages } from '../../services/imageExportService';
import { saveFile } from '../../services/saveFile';

interface ImageExportPanelProps {
  elementId: string;
  onClose: () => void;
}

type Mode = 'long' | 'slice';

const MODES: Array<{ id: Mode; label: string; hint: string; icon: typeof ImageIcon }> = [
  { id: 'long', label: '完整长图', hint: '整篇文章一张图', icon: ImageIcon },
  { id: 'slice', label: '切片多图', hint: '按比例切成几张', icon: Layers },
];

const RATIO_OPTIONS = [
  { label: '3:4 竖图', value: 4 / 3 },
  { label: '1:1 方图', value: 1 },
  { label: '4:3 横图', value: 3 / 4 },
  { label: '16:9 宽图', value: 9 / 16 },
];

/** 导出图片：把预览里的文章截成一张长图，或按比例切成几张 */
export function ImageExportPanel({ elementId, onClose }: ImageExportPanelProps) {
  const [mode, setMode] = useState<Mode>('long');
  const [sliceRatio, setSliceRatio] = useState<number>(4 / 3);
  const [images, setImages] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // 切换模式 / 比例时上一轮可能还没结束，只采用最后一次的结果
    let cancelled = false;
    setIsGenerating(true);
    setError(null);
    (async () => {
      try {
        // 让出一帧，先把加载状态画出来
        await new Promise((resolve) => setTimeout(resolve, 50));
        const imgs = mode === 'long' ? [await generateLongImage(elementId)] : await generateSlicedImages(elementId, sliceRatio);
        if (!cancelled) setImages(imgs);
      } catch (e) {
        if (cancelled) return;
        setError(errorMessage(e, '生成图片失败'));
        setImages([]);
      } finally {
        if (!cancelled) setIsGenerating(false);
      }
    })();
    return () => { cancelled = true; };
  }, [mode, sliceRatio, elementId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fileName = (index: number, stamp = Date.now()) => `${mode === 'long' ? '长图' : '切片'}_${stamp}${images.length > 1 ? `_${index + 1}` : ''}.png`;

  /** 逐张保存：浏览器里两次下载之间隔一下，免得被当成批量弹窗拦掉；桌面版每张一个「另存为」，用户取消就停 */
  const downloadAll = async () => {
    setSaving(true);
    try {
      const stamp = Date.now();
      for (let index = 0; index < images.length; index++) {
        const result = await saveFile(images[index], fileName(index, stamp));
        if (result === 'cancelled') break;
        if (result === 'downloaded') await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm animate-in fade-in duration-150" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="image-export-title" className="flex h-[min(86vh,820px)] w-[min(960px,100%)] flex-col overflow-hidden rounded-[20px] bg-white shadow-2xl ring-1 ring-black/5 animate-in zoom-in-95 duration-150">
        {/* 顶栏：标题、模式、比例、关闭 */}
        <header className="flex flex-none flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-3">
          <h2 id="image-export-title" className="shrink-0 text-[15px] font-bold text-gray-900">导出图片</h2>
          <div role="tablist" aria-label="导出方式" className="flex rounded-lg bg-gray-100 p-0.5">
            {MODES.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={mode === item.id}
                onClick={() => setMode(item.id)}
                title={item.hint}
                className={`inline-flex h-[28px] items-center gap-1.5 rounded-md px-3 text-[13px] transition-colors ${mode === item.id ? 'bg-white font-semibold text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            ))}
          </div>
          {mode === 'slice' && (
            <label className="flex items-center gap-2 text-[12px] text-gray-500">
              比例
              <select
                value={sliceRatio}
                onChange={(event) => setSliceRatio(Number(event.target.value))}
                className="h-[30px] rounded-lg border border-gray-200 bg-white px-2 py-0 text-[13px] text-gray-800 outline-none focus:border-emerald-500"
              >
                {RATIO_OPTIONS.map((option) => <option key={option.label} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          )}
          <button type="button" onClick={onClose} aria-label="关闭导出图片" className="ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-lg p-0 text-gray-500 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* 预览 */}
        <div className="min-h-0 flex-1 overflow-auto bg-gray-50 px-5 py-5">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">{error}</div>
          )}
          {isGenerating ? (
            <div className="flex h-full items-center justify-center gap-2 text-[13px] text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />正在生成图片…
            </div>
          ) : images.length > 0 && (
            <div className={mode === 'long' ? 'flex justify-center' : 'grid grid-cols-2 gap-4 sm:grid-cols-3'}>
              {images.map((img, index) => (
                <figure key={index} className="group relative m-0 overflow-hidden rounded-lg border border-gray-200 bg-white">
                  <div className={`flex items-center justify-center ${mode === 'long' ? 'max-h-none p-3' : 'h-[300px] p-2'}`}>
                    <img src={img} alt={mode === 'long' ? '长图预览' : `切片 ${index + 1}`} className={mode === 'long' ? 'w-[360px] max-w-full' : 'max-h-full max-w-full object-contain'} />
                  </div>
                  <figcaption className="flex items-center justify-between border-t border-gray-100 px-3 py-1.5 text-[12px] text-gray-500">
                    <span>{mode === 'long' ? '长图' : `第 ${index + 1} 张`}</span>
                    <button
                      type="button"
                      onClick={() => void saveFile(img, fileName(index))}
                      className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] text-gray-500 hover:bg-gray-100 hover:text-emerald-700"
                    >
                      <Download className="h-3 w-3" />保存这张
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>

        {/* 底栏：说明 + 全部保存 */}
        <footer className="flex flex-none items-center justify-between gap-3 border-t border-gray-100 px-5 py-2.5">
          <span className="text-[12px] text-gray-500">
            {isGenerating ? '按预览里的样子截图，长文章要几秒。' : images.length ? `已生成 ${images.length} 张，和右侧预览一模一样。` : '按预览里的样子截图。'}
          </span>
          <button
            type="button"
            disabled={!images.length || isGenerating || saving}
            onClick={() => void downloadAll()}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {images.length > 1 ? `保存全部 ${images.length} 张` : '保存图片'}
          </button>
        </footer>
      </div>
    </div>
  );
}
