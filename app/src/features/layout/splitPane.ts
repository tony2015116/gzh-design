import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const STORAGE_KEY = 'gzh_split_editor_pct';
export const DEFAULT_SPLIT = 50;
/** 两边都至少留 320px，否则工具栏会挤坏 */
export const MIN_PANE_PX = 320;

/**
 * 把编辑区占比夹在「编辑区 ≥ minEditor、预览区 ≥ minPreview」的范围里。
 * 预览区的下限按预览模式给（见 previewMinWidth）：再窄，预览就只能整体缩小到看不清。
 * 容器放不下两个下限时，先保住编辑区，剩下的都给预览（预览再按比例缩小）；连编辑区都保不住就退回 50%。
 */
export function clampSplit(pct: number, containerWidth: number, minEditor = MIN_PANE_PX, minPreview = minEditor): number {
  if (!Number.isFinite(pct)) return DEFAULT_SPLIT;
  if (!(containerWidth > minEditor * 2)) return DEFAULT_SPLIT;
  const round = (value: number) => Math.round(value * 10) / 10;
  const low = (minEditor / containerWidth) * 100;
  if (containerWidth < minEditor + minPreview) return round(low);
  const high = 100 - (minPreview / containerWidth) * 100;
  return round(Math.min(high, Math.max(low, pct)));
}

/** 手机外框不缩放时的宽度：iPhone mini 的 375 屏幕 + 两侧边框 */
export const PHONE_FRAME_PX = 397;
/** 宽屏预览最多缩到这个比例（正文约 11px），再小就看不清了 */
export const DESKTOP_MIN_SCALE = 0.8;
/** 预览区自身的左右留白（手机 / 宽屏），实测 */
const PREVIEW_GUTTER = { phone: 32, desktop: 40 } as const;

/** 预览区的最小宽度：手机始终按 iPhone mini 原大显示；宽屏最多缩到 80% */
export function previewMinWidth(previewWidth: number): number {
  return previewWidth <= 375
    ? PHONE_FRAME_PX + PREVIEW_GUTTER.phone
    : Math.ceil(previewWidth * DESKTOP_MIN_SCALE) + PREVIEW_GUTTER.desktop;
}

function loadSplit(): number {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return value > 0 && value < 100 ? value : DEFAULT_SPLIT;
  } catch { return DEFAULT_SPLIT; }
}

/**
 * 编辑区 / 预览区分隔条：拖动、方向键微调、双击恢复对半，比例记在本机。
 * minPreview：预览区最小宽度，随预览模式变（手机 / 宽屏）。
 * 记下的是作者拖到的位置；实际显示时再按当前窗口和预览模式夹一次——
 * 所以从宽屏切回手机，预览区会回到原来拖的位置，而不是停在宽屏要求的宽度。
 */
export function useSplitPane(minPreview = MIN_PANE_PX) {
  const containerRef = useRef<HTMLElement>(null);
  const [preferred, setPreferred] = useState(loadSplit);
  const [containerWidth, setContainerWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const split = containerWidth > 0 ? clampSplit(preferred, containerWidth, MIN_PANE_PX, minPreview) : preferred;

  const clampNow = useCallback((pct: number) => {
    const width = containerRef.current?.getBoundingClientRect().width ?? 0;
    return clampSplit(pct, width, MIN_PANE_PX, minPreview);
  }, [minPreview]);

  const commit = useCallback((pct: number) => {
    const next = clampNow(pct);
    setPreferred(next);
    try { localStorage.setItem(STORAGE_KEY, String(next)); } catch { /* 存不下就只在本次生效 */ }
  }, [clampNow]);

  // 窗口变宽变窄时重新量一次，避免某一栏被挤到看不见
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const pctFromPointer = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return split;
    return ((clientX - rect.left) / rect.width) * 100;
  };

  const handleProps = {
    role: 'separator' as const,
    'aria-orientation': 'vertical' as const,
    'aria-label': '拖动调整编辑区和预览区宽度（双击恢复对半）',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': Math.round(split),
    tabIndex: 0,
    title: '拖动调整宽度，双击恢复对半',
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      setPreferred(clampNow(pctFromPointer(event.clientX)));
    },
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      setDragging(false);
      commit(pctFromPointer(event.clientX));
    },
    onPointerCancel: () => setDragging(false),
    onDoubleClick: () => commit(DEFAULT_SPLIT),
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 10 : 2;
      if (event.key === 'ArrowLeft') { event.preventDefault(); commit(split - step); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); commit(split + step); }
      else if (event.key === 'Home' || event.key === 'Enter') { event.preventDefault(); commit(DEFAULT_SPLIT); }
    },
  };

  return { containerRef, split, dragging, handleProps };
}

/** 盯着一个元素的宽度（工具条按宽度收起分组名用）。不用 CSS 容器查询：它会让下拉面板被压在下面。 */
export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
