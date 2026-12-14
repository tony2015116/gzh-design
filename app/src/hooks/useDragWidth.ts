import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export interface DragWidthOptions {
  /** 记在 localStorage 里的名字 */
  storageKey: string;
  initial: number;
  min: number;
  max: number;
  /** 拖手在面板的哪一边：右边（左侧栏）往右拖变宽；左边（右侧栏）往左拖变宽 */
  edge: 'left' | 'right';
}

/**
 * 可以拖边缘调宽窄的面板：记住宽度，双击恢复默认，键盘 ←/→ 每次 20px。
 * 返回的 handleProps 直接铺到拖手元素上。
 */
export function useDragWidth({ storageKey, initial, min, max, edge }: DragWidthOptions) {
  const clamp = useCallback((value: number) => Math.round(Math.min(max, Math.max(min, value))), [min, max]);
  const [width, setWidth] = useState(() => {
    try {
      const value = Number(localStorage.getItem(storageKey));
      return Number.isFinite(value) && value > 0 ? Math.round(Math.min(max, Math.max(min, value))) : initial;
    } catch {
      return initial;
    }
  });
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);
  const widthRef = useRef(width);
  useEffect(() => { widthRef.current = width; }, [width]);

  const save = useCallback((value: number) => {
    try {
      if (value === initial) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(value));
    } catch { /* 下次打开回到默认宽度 */ }
  }, [initial, storageKey]);

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      if (!start.current) return;
      const delta = event.clientX - start.current.x;
      setWidth(clamp(start.current.width + (edge === 'right' ? delta : -delta)));
    };
    const up = () => { start.current = null; setDragging(false); save(widthRef.current); };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    const { cursor, userSelect } = document.body.style;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.body.style.cursor = cursor;
      document.body.style.userSelect = userSelect;
    };
  }, [dragging, clamp, edge, save]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    start.current = { x: event.clientX, width: widthRef.current };
    setDragging(true);
  }, []);
  const onDoubleClick = useCallback(() => { setWidth(initial); save(initial); }, [initial, save]);
  const onKeyDown = useCallback((event: { key: string; preventDefault: () => void }) => {
    const grow = edge === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = edge === 'right' ? 'ArrowLeft' : 'ArrowRight';
    const step = event.key === grow ? 20 : event.key === shrink ? -20 : 0;
    if (!step) return;
    event.preventDefault();
    const next = clamp(widthRef.current + step);
    setWidth(next);
    save(next);
  }, [clamp, edge, save]);

  return {
    width,
    dragging,
    handleProps: {
      role: 'separator' as const,
      'aria-orientation': 'vertical' as const,
      'aria-valuemin': min,
      'aria-valuemax': max,
      'aria-valuenow': width,
      tabIndex: 0,
      onPointerDown,
      onDoubleClick,
      onKeyDown,
    },
  };
}
