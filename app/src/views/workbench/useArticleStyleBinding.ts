/**
 * 排版跟着文章走：
 * - 打开一篇文章：它存过排版就换成它的；老文章没存过，就把当时的排版记成它的
 * - 在这篇上改排版：停一下就存进这篇（拖滑块时不会每一下都写硬盘）
 * - 本机记的「当前排版」（gzh_current_style）还在，新建文章沿用它
 */
import { useEffect, useRef } from 'react';
import type { ArticleLibrary } from '../../features/library/useArticleLibrary';
import { articleStyleKey, normalizeArticleStyle } from '../../features/library/articleStyle';
import type { ArticleStyle } from '../../features/library/articleStyle';

const WRITE_DELAY = 400;

interface Options {
  library: ArticleLibrary;
  /** 现在界面上的排版 */
  value: ArticleStyle;
  /** 换成某份排版 */
  apply: (style: ArticleStyle) => void;
  /** 打开了一篇文章；changed：排版因此换了 */
  onBound?: (style: ArticleStyle, changed: boolean) => void;
}

export function useArticleStyleBinding({ library, value, apply, onBound }: Options) {
  const key = articleStyleKey(value);
  const currentId = library.current?.id;
  const latest = useRef({ library, value, apply, onBound });
  useEffect(() => { latest.current = { library, value, apply, onBound }; });

  const boundIdRef = useRef<string | null>(null);
  /** 刚换文章的那一次不写：那时界面上还是上一篇的排版 */
  const justBoundRef = useRef(false);
  const pendingRef = useRef<{ id: string; style: ArticleStyle; timer: number } | null>(null);

  const writeNow = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingRef.current = null;
    void latest.current.library.setArticleStyle(pending.id, pending.style).catch(() => {});
  };

  // 换文章
  useEffect(() => {
    const { library: lib, value: shown, apply: applyStyle, onBound: bound } = latest.current;
    const article = lib.current;
    if (!article || boundIdRef.current === article.id) return;
    writeNow(); // 上一篇还没存的改动，存回上一篇
    boundIdRef.current = article.id;
    justBoundRef.current = true;
    const stored = normalizeArticleStyle(article.meta.style);
    if (!stored) {
      void lib.setArticleStyle(article.id, shown).catch(() => {});
      bound?.(shown, false);
      return;
    }
    const changed = articleStyleKey(stored) !== articleStyleKey(shown);
    if (changed) applyStyle(stored);
    bound?.(stored, changed);
  }, [currentId]);

  // 在这篇上改排版
  useEffect(() => {
    const article = latest.current.library.current;
    if (!article || boundIdRef.current !== article.id) return;
    if (justBoundRef.current) { justBoundRef.current = false; return; }
    if (key === articleStyleKey(article.meta.style)) {
      // 改回了存着的样子：撤掉还没写的那次
      if (pendingRef.current?.id === article.id) { window.clearTimeout(pendingRef.current.timer); pendingRef.current = null; }
      return;
    }
    if (pendingRef.current) window.clearTimeout(pendingRef.current.timer);
    pendingRef.current = { id: article.id, style: latest.current.value, timer: window.setTimeout(writeNow, WRITE_DELAY) };
  }, [key, currentId]);

  // 关窗口前把没写的写掉
  useEffect(() => {
    window.addEventListener('pagehide', writeNow);
    return () => { window.removeEventListener('pagehide', writeNow); writeNow(); };
  }, []);
}
