import { useEffect, useRef, type RefObject } from 'react';

/** 和微信深色模式一样的底色、字色（mp-darkmode 的默认值） */
const DARK_BG = '#191919';
const DARK_TEXT = '#a3a3a3';

type DarkmodeModule = typeof import('mp-darkmode').default;
let loading: Promise<DarkmodeModule> | null = null;
const loadDarkmode = () => (loading ??= import('mp-darkmode').then((mod) => (mod as unknown as { default?: DarkmodeModule }).default ?? (mod as unknown as DarkmodeModule)));

/**
 * 预览的深色模式（手机和宽屏都用）：用微信官方的转换算法（mp-darkmode）处理正文的一份副本，盖在原来的预览上面。
 *
 * 原来的 #wechat-article-preview 一点不改（只是透明了），复制、推送、导出、同步滚动、点预览跳到原文都照常用它；
 * 副本不接鼠标，点击会落到下面的原预览上。正文变了副本跟着重做。
 */
export function PreviewDarkLayer({ hostRef }: { hostRef: RefObject<HTMLDivElement | null> }) {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const layer = layerRef.current;
    if (!host || !layer) return;
    let cancelled = false;
    let timer = 0;

    const render = async () => {
      const source = host.querySelector('#wechat-article-preview');
      if (!source || cancelled) return;
      const Darkmode = await loadDarkmode().catch(() => null);
      if (cancelled) return;
      const copy = source.cloneNode(true) as HTMLElement;
      // 副本里不能有同样的 id，免得复制、推送找错元素
      copy.removeAttribute('id');
      copy.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
      layer.replaceChildren(copy);
      if (!Darkmode) { layer.dataset.fallback = ''; return; }
      delete layer.dataset.fallback;
      try {
        Darkmode.run([copy, ...copy.querySelectorAll('*')], {
          mode: 'dark',
          needJudgeFirstPage: false,
          cssSelectorsPrefix: '.wb-preview-dark-layer',
          defaultDarkBgColor: DARK_BG,
          defaultDarkTextColor: DARK_TEXT,
          error: () => undefined,
        });
      } catch {
        layer.dataset.fallback = '';
      }
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void render(), 160);
    };
    void render();
    const observer = new MutationObserver(schedule);
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      observer.disconnect();
      layer.replaceChildren();
    };
  }, [hostRef]);

  return <div ref={layerRef} className="wb-preview-dark-layer" aria-hidden="true" />;
}

