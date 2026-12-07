import { useEffect, useRef, useState } from 'react';
import { Loader2, Palette, X } from 'lucide-react';
import '../../components/ui/import-article.css';
import { getTheme } from '../../core/theme';
import type { CurrentStyleSelection } from '../../core/styleScheme';
import { getWechatBridge, unwrap } from '../../services/wechatDraft';
import { isWechatArticle, normalizeUrl } from './importFromUrl';
import { sniffScheme, type SniffResult } from './schemeSniff';

/** 从一篇公众号文章反推排版方案：读完先给用户看读到了什么，确认后存成「我的方案」并套用 */
export function SniffSchemeDialog({ base, onSave, onClose }: {
  base: CurrentStyleSelection;
  onSave: (result: SniffResult) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SniffResult | null>(null);
  const desktop = typeof window !== 'undefined' && Boolean(window.gzhDesktop?.web) && Boolean(getWechatBridge());

  useEffect(() => {
    dialog.current?.showModal();
    navigator.clipboard?.readText?.()
      .then((text) => { const value = text.trim(); if (isWechatArticle(value)) setUrl((current) => current || value); })
      .catch(() => undefined);
  }, []);

  const read = async () => {
    setError('');
    setResult(null);
    setBusy(true);
    try {
      const target = normalizeUrl(url);
      if (!isWechatArticle(target)) throw new Error('只支持公众号文章链接（mp.weixin.qq.com/s/…）。');
      const web = window.gzhDesktop?.web;
      if (!web) throw new Error('这个功能只能在桌面版里用。');
      const page = await unwrap(web.fetchPage(target));
      setResult(sniffScheme(new DOMParser().parseFromString(page.html, 'text/html'), base));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const swatch = (color: string, label: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span style={{ width: 16, height: 16, borderRadius: 4, background: color, border: '1px solid #0002' }} />{label}
    </span>
  );

  return (
    <dialog ref={dialog} className="import-article-modal" aria-labelledby="sniff-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <header>
        <div><span>从文章生成方案</span><h2 id="sniff-title">照着一篇公众号文章的排版来</h2></div>
        <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={20} /></button>
      </header>
      <form className="import-article-body" onSubmit={(event) => { event.preventDefault(); if (!busy) void read(); }}>
        <label className="import-file" style={{ alignItems: 'center' }}>
          <span className="import-file-icon"><Palette size={20} /></span>
          <input
            value={url}
            onChange={(event) => { setUrl(event.target.value); setResult(null); }}
            placeholder="粘贴一篇你喜欢的公众号文章链接"
            aria-label="公众号文章链接"
            disabled={busy || !desktop}
            style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', font: 'inherit', fontSize: 14, color: 'inherit', outline: 'none' }}
          />
        </label>
        <p>
          {desktop
            ? '读出这篇文章的正文字号、行距、段落间距、强调色、加粗和引用样式，生成一份「我的方案」。只读数字和颜色，文章的文字和图片都不会带过来。'
            : '这个功能只能在桌面版里用。'}
        </p>
        {result && (
          <div className="import-text-preview" style={{ maxHeight: 220, color: 'inherit' }}>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 10 }}>
              {result.accent && swatch(result.accent, `文章强调色 ${result.accent}`)}
              {swatch(getTheme(result.selection.themeId)?.primary ?? '#999', `套用主题色「${getTheme(result.selection.themeId)?.name ?? ''}」`)}
              {swatch(result.selection.emphasis.color, '加粗底色')}
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>{result.notes.map((note) => <li key={note}>{note}</li>)}</ul>
          </div>
        )}
        {error && <p role="alert" className="import-article-error">{error}</p>}
      </form>
      <footer>
        <span style={{ fontSize: 12, color: 'var(--im-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {busy && <><Loader2 size={14} className="animate-spin" />正在读取文章…</>}
        </span>
        <div>
          <button type="button" disabled={busy} onClick={onClose}>取消</button>
          {result
            ? <button type="button" className="import-replace" onClick={() => onSave(result)}>保存为我的方案并套用</button>
            : <button type="button" className="import-replace" disabled={busy || !url.trim() || !desktop} onClick={() => void read()}>读取排版</button>}
        </div>
      </footer>
    </dialog>
  );
}
