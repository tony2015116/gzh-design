import { useEffect, useRef } from 'react';
import './picgo-offline.css';

interface Props {
  /** 复制正文，还是导出 Markdown（图床链接） */
  kind: 'copy' | 'markdown';
  /** 还要传到图床的本机图片张数 */
  count: number;
  onRetry: () => void;
  /** 不传图床，照样复制 / 导出 */
  onForce: () => void;
  /** 改用推草稿箱（只有复制时有） */
  onPush?: () => void;
  onClose: () => void;
}

/** 复制、导出图床版时 PicGo 不在线：说清楚为什么、怎么办，让用户选 */
export function PicgoOfflineDialog({ kind, count, onRetry, onForce, onPush, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const copy = kind === 'copy';
  return (
    <dialog ref={ref} className="po-dialog" aria-label="PicGo 没连上" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <h2>{copy ? 'PicGo 没连上，图片可能贴不过去' : 'PicGo 没连上，图片还是本机路径'}</h2>
      <p>这篇有 <b>{count} 张本机图片</b>还没传到图床。</p>
      <ul>
        <li><b>为什么</b>：{copy ? '复制要先把它们传到图床，粘贴到公众号后台才会显示' : '导出的 Markdown 要用图床链接，别的平台才看得到这些图'}</li>
        <li>
          <b>怎么办</b>：
          <ol>
            <li>打开 PicGo，点「重试」</li>
            {copy
              ? <li>或者改用「推草稿箱」：它自己把图传到公众号，不需要 PicGo</li>
              : <li>或者「仍然导出」：这几张保持本机路径，之后再导出一次</li>}
          </ol>
        </li>
      </ul>
      <footer>
        <button type="button" onClick={onForce}>{copy ? '仍然复制（图片可能不显示）' : '仍然导出'}</button>
        {copy && onPush && <button type="button" onClick={onPush}>推草稿箱</button>}
        <button type="button" className="is-primary" onClick={onRetry} autoFocus>重试</button>
      </footer>
    </dialog>
  );
}
