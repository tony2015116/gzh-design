import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

const KEY = 'luobo_agent_width';
export const PANEL_DEFAULT = 360;
export const PANEL_MIN = 300;
export const PANEL_MAX = 720;

const clamp = (value: number) => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, value)));

function loadWidth(): number {
  try {
    const value = Number(localStorage.getItem(KEY));
    return Number.isFinite(value) && value > 0 ? clamp(value) : PANEL_DEFAULT;
  } catch {
    return PANEL_DEFAULT;
  }
}

function saveWidth(width: number) {
  try {
    if (width === PANEL_DEFAULT) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(width));
  } catch { /* 下次打开回到默认宽度 */ }
}

/** AI 写作面板的宽度：拖左边缘调，记住；双击回到默认。键盘 ←/→ 每次 20px。 */
export function usePanelWidth() {
  const [width, setWidth] = useState(loadWidth);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const widthRef = useRef(width);
  useEffect(() => { widthRef.current = width; }, [width]);

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      if (!drag.current) return;
      // 面板在右边：往左拖变宽
      setWidth(clamp(drag.current.startWidth + drag.current.startX - event.clientX));
    };
    const up = () => {
      drag.current = null;
      setDragging(false);
      saveWidth(widthRef.current);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    const cursor = document.body.style.cursor;
    const select = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.body.style.cursor = cursor;
      document.body.style.userSelect = select;
    };
  }, [dragging]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { startX: event.clientX, startWidth: widthRef.current };
    setDragging(true);
  }, []);

  const reset = useCallback(() => { setWidth(PANEL_DEFAULT); saveWidth(PANEL_DEFAULT); }, []);

  const onKeyDown = useCallback((event: { key: string; preventDefault: () => void }) => {
    const step = event.key === 'ArrowLeft' ? 20 : event.key === 'ArrowRight' ? -20 : 0;
    if (!step) return;
    event.preventDefault();
    const next = clamp(widthRef.current + step);
    setWidth(next);
    saveWidth(next);
  }, []);

  return { width, dragging, onPointerDown, onKeyDown, reset };
}
