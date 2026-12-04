import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

const STORAGE_KEY = 'gzh_split_editor_pct';
export const DEFAULT_SPLIT = 50;
/** 两边都至少留 320px，否则工具栏会挤坏 */
export const MIN_PANE_PX = 320;

/** 把编辑区占比限制在两栏都不小于 MIN_PANE_PX 的范围里（容器太窄时退回 50%）。 */
export function clampSplit(pct: number, containerWidth: number, minPx = MIN_PANE_PX): number {
  if (!Number.isFinite(pct)) return DEFAULT_SPLIT;
  if (!(containerWidth > minPx * 2)) return DEFAULT_SPLIT;
  const min = (minPx / containerWidth) * 100;
  return Math.round(Math.min(100 - min, Math.max(min, pct)) * 10) / 10;
}

function loadSplit(): number {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return value > 0 && value < 100 ? value : DEFAULT_SPLIT;
  } catch { return DEFAULT_SPLIT; }
}

/** 编辑区 / 预览区分隔条：拖动、方向键微调、双击恢复对半，比例记在本机。 */
export function useSplitPane() {
  const containerRef = useRef<HTMLElement>(null);
  const [split, setSplit] = useState(loadSplit);
  const [dragging, setDragging] = useState(false);

  const commit = useCallback((pct: number) => {
    const width = containerRef.current?.getBoundingClientRect().width ?? 0;
    const next = clampSplit(pct, width);
    setSplit(next);
    try { localStorage.setItem(STORAGE_KEY, String(next)); } catch { /* 存不下就只在本次生效 */ }
  }, []);

  // 窗口缩小时重新夹一次，避免某一栏被挤到看不见
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setSplit((current) => clampSplit(current, entry.contentRect.width));
    });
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
      const width = containerRef.current?.getBoundingClientRect().width ?? 0;
      setSplit(clampSplit(pctFromPointer(event.clientX), width));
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
