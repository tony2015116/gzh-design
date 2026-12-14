import { useEffect, useRef } from 'react';

/**
 * 工具条放不下就逐级收起：按顺序一级一级加上 levels 里的 class，直到不溢出、不重叠为止。
 *
 * 以前按固定宽度门槛收起，门槛是按「默认几个主题色」实测的；加了自定义颜色或新按钮后，
 * 实际需要的宽度变大，按钮就会叠在一起。现在每次宽度或内容变了都实际量一次。
 *
 * class 直接加在 DOM 上，不经过 React 状态：拖动分栏时不会让整个排版页反复重渲染。
 * 元素自己的 className 要保持不变（React 只在 className 变化时才改写它）。
 */
export function useToolbarFit<T extends HTMLElement>(levels: string[]) {
  const ref = useRef<T>(null);
  const levelsKey = levels.join(' ');

  useEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const classes = levelsKey.split(' ').filter(Boolean);

    const overflowing = () => {
      if (bar.scrollWidth > bar.clientWidth + 1) return true;
      const barRight = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight || '0');
      for (const child of Array.from(bar.children) as HTMLElement[]) {
        if (getComputedStyle(child).display === 'none') continue;
        // 收缩的分组：内容比分组本身宽，就会压到右边的按钮上
        if (child.scrollWidth > child.clientWidth + 1) return true;
        if (child.getBoundingClientRect().right > barRight + 1) return true;
      }
      return false;
    };

    let frame = 0;
    const fit = () => {
      frame = 0;
      if (!bar.clientWidth) return;
      bar.classList.remove(...classes);
      for (const name of classes) {
        if (!overflowing()) break;
        bar.classList.add(name);
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };

    fit();
    let lastWidth = bar.clientWidth;
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      // 只看宽度：折成两行时高度会变，不用为这个再量一次
      if (bar.clientWidth === lastWidth) return;
      lastWidth = bar.clientWidth;
      schedule();
    });
    resize?.observe(bar);
    // 内容变了（加减主题色、版式名字变长……）也重新量；只看子节点和文字，自己改 class 不会触发
    const mutation = new MutationObserver(schedule);
    mutation.observe(bar, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', schedule);
    document.fonts?.ready.then(schedule).catch(() => {});
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize?.disconnect();
      mutation.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [levelsKey]);

  return ref;
}
