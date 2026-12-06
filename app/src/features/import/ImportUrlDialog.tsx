import { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, X } from 'lucide-react';
import '../../components/ui/import-article.css';
import { canImportWechat, canRehostImages, importFromUrl, type ImportStatus, type UrlImportResult } from './importService';
import { isWechatArticle } from './importFromUrl';

/**
 * 从链接导入：填网址 → 取正文 → 图片转存到 PicGo → 交给已有的「替换 / 追加」导入确认窗口。
 * 剪贴板里正好是网址时自动填好。
 */
export function ImportUrlDialog({ onImported, onClose }: { onImported: (result: UrlImportResult) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [rehost, setRehost] = useState(true);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState('');
  const busy = status !== null;
  const rehostAvailable = canRehostImages();
  const wechat = isWechatArticle(url.trim().startsWith('http') ? url.trim() : `https://${url.trim()}`);

  useEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
    navigator.clipboard?.readText?.()
      .then((text) => { const value = text.trim(); if (/^https?:\/\/\S+$/i.test(value)) setUrl((current) => current || value); })
      .catch(() => undefined);
  }, []);

  const run = async () => {
    setError('');
    setStatus({ step: 'fetch' });
    try {
      onImported(await importFromUrl(url, { rehost: rehost && rehostAvailable, onStatus: setStatus }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus(null);
    }
  };

  const statusText = status?.step === 'images'
    ? `正在把图片传到 PicGo 图床（${status.done}/${status.total}）…`
    : '正在读取网页…';

  return (
    <dialog ref={dialog} className="import-article-modal" aria-labelledby="import-url-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header>
        <div><span>从链接导入</span><h2 id="import-url-title">把一篇网页文章变成草稿</h2></div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={20} /></button>
      </header>
      <form className="import-article-body" onSubmit={(event) => { event.preventDefault(); if (!busy) void run(); }}>
        <label className="import-file" style={{ alignItems: 'center' }}>
          <span className="import-file-icon"><Globe size={20} /></span>
          <input
            ref={input}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="粘贴文章网址，比如 https://mp.weixin.qq.com/s/…"
            aria-label="文章网址"
            disabled={busy}
            style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', font: 'inherit', fontSize: 14, color: 'inherit', outline: 'none' }}
          />
        </label>
        <p>
          {wechat
            ? (canImportWechat() ? '公众号文章由这台电脑直接读取，网址不会发给任何第三方。' : '公众号文章只能在桌面版里导入。')
            : '其他网页交给 Jina Reader（r.jina.ai）提取正文：网址会发给它，别的都不会。登录墙、付费墙后面的页面取不到。'}
        </p>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, lineHeight: 1.8 }}>
          <input type="checkbox" checked={rehost && rehostAvailable} disabled={!rehostAvailable || busy} onChange={(event) => setRehost(event.target.checked)} style={{ marginTop: 5 }} />
          <span>
            把文章里的图片传到我的 PicGo 图床（推荐）
            <br />
            <small style={{ color: 'var(--im-muted)' }}>
              {rehostAvailable ? '需要 PicGo 正在运行。公众号的图片在微信以外通常显示不了，转存后才能正常预览和发布。' : '网页版不能下载其他网站的图片，图片会保留原地址。'}
            </small>
          </span>
        </label>
        {error && <p role="alert" className="import-article-error">{error}</p>}
      </form>
      <footer>
        <span style={{ fontSize: 12, color: 'var(--im-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {busy && <><Loader2 size={14} className="animate-spin" />{statusText}</>}
        </span>
        <div>
          <button type="button" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="import-replace" disabled={busy || !url.trim()} onClick={() => void run()}>导入</button>
        </div>
      </footer>
    </dialog>
  );
}
