import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * 宽屏预览（677px）放不下时整体等比缩小，而不是把右边裁掉。
 *
 * 和手机外框一样用 transform 缩放：版面本身仍按 677px 排，复制、导出、推送拿到的都是原尺寸。
 * transform 不改变占位高度，所以外面再包一层、把高度设成「实际高度 × 缩放比」，
 * 滚动条长度和左右滚动同步才对得上。
 */
export function FitToWidth({ width, children }: { width: number; children: ReactNode }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const available = outer.clientWidth;
      if (available > 0) setScale(Math.min(1, available / width));
      // offsetHeight 是缩放前的版面高度
      setHeight(inner.offsetHeight);
    });
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [width]);

  const scaled = scale < 1;
  return (
    <div ref={outerRef} className="wb-fit-width" data-scale={scaled ? scale.toFixed(3) : undefined}>
      <div
        style={{
          width: `${width * scale}px`,
          height: scaled && height !== null ? `${height * scale}px` : undefined,
          margin: '0 auto',
        }}
      >
        <div
          ref={innerRef}
          style={{ width: `${width}px`, transform: scaled ? `scale(${scale})` : undefined, transformOrigin: 'top left' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
