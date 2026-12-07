/**
 * 「自己调」打开时预览里的取元素（参考 Mars）：鼠标停在哪个元素上就把它框出来，标上它属于哪一组；
 * 点一下交给「自己调」跳到那一组。框是盖在文章上面的一层，不改文章本身，复制导出都不受影响。
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { SECTION_TITLES, sectionAt, type StudioSectionId } from '../../core/elementStyle';

interface Mark { top: number; left: number; width: number; height: number; section: StudioSectionId }

interface Props {
  /** 预览文章根节点的 id */
  rootId: string;
  onPick: (section: StudioSectionId) => void;
  /** 悬停到的分组变了（给预览上方的提示条用） */
  onHover?: (section: StudioSectionId | null) => void;
}

export function PreviewPicker({ rootId, onPick, onHover }: Props) {
  const [mark, setMark] = useState<Mark | null>(null);

  useEffect(() => {
    let lit: Element | null = null;
    const rootOf = (target: EventTarget | null) => {
      const root = document.getElementById(rootId);
      return root && target instanceof Element && root.contains(target) ? root : null;
    };
    const clear = () => {
      if (!lit) return;
      lit = null;
      setMark(null);
      onHover?.(null);
    };
    const onOver = (event: MouseEvent) => {
      const root = rootOf(event.target);
      if (!root) { clear(); return; }
      const hit = sectionAt(event.target as Element, root);
      if (hit.el === lit) return;
      lit = hit.el;
      const rect = hit.el.getBoundingClientRect();
      setMark({ top: rect.top, left: rect.left, width: rect.width, height: rect.height, section: hit.section });
      onHover?.(hit.section);
    };
    const onClick = (event: MouseEvent) => {
      const root = rootOf(event.target);
      if (!root) return;
      // 链接不跳转，其他点击处理（比如跳到编辑区对应行）也不触发
      event.preventDefault();
      event.stopPropagation();
      onPick(sectionAt(event.target as Element, root).section);
      clear();
    };
    document.addEventListener('mouseover', onOver);
    document.addEventListener('click', onClick, true);
    document.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    document.documentElement.classList.add('is-picking');
    return () => {
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
      document.documentElement.classList.remove('is-picking');
      onHover?.(null);
    };
  }, [rootId, onPick, onHover]);

  if (!mark) return null;
  return createPortal(
    <div
      className={`pick-mark${mark.top < 90 ? ' is-below' : ''}`}
      style={{ top: mark.top, left: mark.left, width: mark.width, height: mark.height }}
      aria-hidden
    >
      <span className="pick-tag">{SECTION_TITLES[mark.section]}</span>
    </div>,
    document.body,
  );
}
