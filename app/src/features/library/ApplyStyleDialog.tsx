import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Article } from './libraryModel';
import { articleStyleColor, articleStyleKey, articleStyleLabel } from './articleStyle';
import type { ArticleStyle } from './articleStyle';
import './apply-style.css';

interface Props {
  /** 当前这篇（不在列表里） */
  currentId?: string;
  articles: Article[];
  style: ArticleStyle;
  onApply: (ids: string[]) => void;
  onClose: () => void;
}

/** 把这篇的排版应用到其他文章：默认一篇都不勾，已定稿的标出来 */
export function ApplyStyleDialog({ currentId, articles, style, onApply, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const key = articleStyleKey(style);
  const others = useMemo(() => articles.filter((article) => article.id !== currentId), [articles, currentId]);
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const drafts = others.filter((article) => !article.meta.finalizedAt && articleStyleKey(article.meta.style) !== key);
  const allDrafts = drafts.length > 0 && drafts.every((article) => checked.has(article.id));
  const toggleDrafts = () => setChecked((current) => {
    const next = new Set(current);
    for (const article of drafts) { if (allDrafts) next.delete(article.id); else next.add(article.id); }
    return next;
  });
  const count = checked.size;
  const color = articleStyleColor(style);

  return (
    <dialog ref={ref} className="as-dialog" aria-label="把这篇的排版应用到其他文章" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header>
        <h2>把这篇的排版应用到…</h2>
        <button type="button" className="as-close" onClick={onClose} aria-label="关闭"><X size={16} /></button>
      </header>
      <p className="as-sub">
        当前：<span className="as-chip">{color && <i style={{ background: color }} />}{articleStyleLabel(style)}</span>
        勾上的文章会换成这套，右边是它们现在的排版。
      </p>
      {others.length === 0 ? (
        <p className="as-empty">还没有别的文章。</p>
      ) : (
        <>
          {drafts.length > 1 && (
            <button type="button" className="as-all" onClick={toggleDrafts}>{allDrafts ? '全不选' : `全选未定稿的（${drafts.length} 篇）`}</button>
          )}
          <ul className="as-list">
            {others.map((article) => {
              const same = articleStyleKey(article.meta.style) === key;
              const dot = articleStyleColor(article.meta.style);
              return (
                <li key={article.id}>
                  <label className={same ? 'is-same' : undefined}>
                    <input type="checkbox" checked={checked.has(article.id)} disabled={same} onChange={() => toggle(article.id)} />
                    <span className="as-name" title={article.title}>{article.title}</span>
                    {article.meta.finalizedAt ? <span className="as-final">已定稿</span> : null}
                    <span className="as-cur">
                      {same ? '已经是这套' : <>{dot && <i style={{ background: dot }} />}{articleStyleLabel(article.meta.style)}</>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {others.some((article) => article.meta.finalizedAt) && (
            <p className="as-note">已定稿的文章要自己勾，免得改掉已经定好的样子。</p>
          )}
        </>
      )}
      <footer>
        <button type="button" onClick={onClose}>取消</button>
        <button type="button" className="is-primary" disabled={!count} onClick={() => onApply([...checked])}>
          {count ? `应用到 ${count} 篇` : '应用'}
        </button>
      </footer>
    </dialog>
  );
}
