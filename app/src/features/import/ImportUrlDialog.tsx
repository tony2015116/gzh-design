import { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, X } from 'lucide-react';
import '../../components/ui/import-article.css';
import {
  canDownloadImages,
  canImportWechat,
  canSaveLocalImages,
  getImportImageMode,
  getImportSniff,
  importFromUrl,
  setImportImageMode,
  setImportSniff,
  type ImageMode,
  type ImportStatus,
  type UrlImportResult,
} from './importService';
import { isWechatArticle } from './importFromUrl';

/**
 * 从链接导入：贴网址 → 取正文 → 图片存进本机 images/ 文件夹（或传到 PicGo）→ 新建草稿 / 交给导入确认窗口。
 * 剪贴板里正好是网址时自动填好：通常的用法是「在浏览器里复制地址，过来点一下」（同火星编辑器）。
 * 图片怎么处理、要不要扒排版，都记住上次的选择。
 */
export function ImportUrlDialog({ target, onImported, onClose }: {
  /** 导入到哪：新文章（可带文件夹名）或当前文章 */
  target: { kind: 'new'; folder?: string } | { kind: 'current' };
  onImported: (result: UrlImportResult, options: { sniff: boolean }) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [imageMode, setImageMode] = useState<ImageMode>(getImportImageMode);
  const [sniff, setSniff] = useState(getImportSniff);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState('');
  const busy = status !== null;
  const local = canSaveLocalImages();
  const download = canDownloadImages();
  const trimmed = url.trim();
  const wechat = isWechatArticle(/^https?:/i.test(trimmed) ? trimmed : `https://${trimmed}`);

  useEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
    navigator.clipboard?.readText?.()
      .then((text) => {
        const value = text.trim();
        if (/^https?:\/\/\S+$/i.test(value)) { setUrl((current) => current || value); requestAnimationFrame(() => input.current?.select()); }
      })
      .catch(() => undefined);
  }, []);

  const run = async () => {
    if (!trimmed || busy) return;
    setError('');
    setStatus({ step: 'fetch' });
    try {
      onImported(await importFromUrl(url, { images: imageMode, onStatus: setStatus }), { sniff: sniff && wechat });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus(null);
    }
  };

  const pickMode = (mode: ImageMode) => { setImageMode(mode); setImportImageMode(mode); };
  const statusText = status?.step === 'images'
    ? `${status.mode === 'local' ? '正在存图' : '正在传到 PicGo 图床'} ${status.done}/${status.total}…`
    : '正在抓取正文…';
  const where = target.kind === 'current' ? '导入到当前文章（可以选替换或追加）' : `存成${target.folder ? `「${target.folder}」里` : '文章库里'}的一篇新草稿，标题就是文章标题`;
  const option = (mode: ImageMode, label: string, note: string, enabled = true) => (
    <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', opacity: enabled ? 1 : 0.5 }}>
      <input type="radio" name="import-image-mode" checked={imageMode === mode} disabled={!enabled || busy} onChange={() => pickMode(mode)} style={{ marginTop: 5 }} />
      <span>{label}<br /><small style={{ color: 'var(--im-muted)' }}>{note}</small></span>
    </label>
  );

  return (
    <dialog ref={dialog} className="import-article-modal" aria-labelledby="import-url-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header>
        <div><span>从链接导入</span><h2 id="import-url-title">把一篇网页文章变成草稿</h2></div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={20} /></button>
      </header>
      <form className="import-article-body" onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <label className="import-file" style={{ alignItems: 'center' }}>
          <span className="import-file-icon"><Globe size={20} /></span>
          <input
            ref={input}
            value={url}
            onChange={(event) => { setUrl(event.target.value); setError(''); }}
            placeholder="粘贴文章网址，比如 https://mp.weixin.qq.com/s/…"
            aria-label="文章网址"
            spellCheck={false}
            disabled={busy}
            style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', font: 'inherit', fontSize: 13, color: 'inherit', outline: 'none' }}
          />
        </label>
        <p>
          抓下来的是正文：导航栏、侧边栏、推荐位、评论区都不会跟着进来。{where}。
          {wechat
            ? (canImportWechat() ? '公众号文章由这台电脑直接读取，网址不会发给任何第三方。' : '公众号文章只能在桌面版里导入。')
            : trimmed ? '其他网页交给 Jina Reader（r.jina.ai）提取正文：网址会发给它，别的都不会。登录墙、付费墙后面的页面取不到。' : ''}
        </p>

        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8, fontSize: 12, lineHeight: 1.8 }}>
          <legend style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>正文里的图片</legend>
          {option('local', '存进本机 images 文件夹（推荐）', local ? '图成了本地文件，复制、导长图、推草稿都不用再看对方图床的脸色。文件夹位置在「设置 → PicGo 图床」里。' : '只有桌面版能存到本机。', local)}
          {option('picgo', '传到我的 PicGo 图床', download ? '需要 PicGo 正在运行。正文里换成图床链接，适合还要发到别的平台。' : '网页版不能下载其他网站的图片。', download)}
          {option('keep', '不转存，保留原链接', '公众号的图片在微信以外多半显示不了（防盗链）。')}
        </fieldset>

        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12, lineHeight: 1.8, opacity: wechat ? 1 : 0.5 }}>
          <input type="checkbox" checked={sniff && wechat} disabled={!wechat || busy} onChange={(event) => { setSniff(event.target.checked); setImportSniff(event.target.checked); }} style={{ marginTop: 5 }} />
          <span>
            顺带把这篇文章的排版扒成方案
            <br />
            <small style={{ color: 'var(--im-muted)' }}>
              {wechat
                ? '读它的字号行距、标题和引用样式、强调色，存进「我的方案」并当场套用，之后可以接着调。用图片做的标题和花饰扒不下来。默认不开：它会改掉当前的排版。'
                : '只有公众号文章能扒排版。'}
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
          <button type="button" className="import-replace" disabled={busy || !trimmed} onClick={() => void run()}>
            {target.kind === 'current' ? '抓取正文' : '抓取并新建草稿'}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
