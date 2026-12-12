import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, FileDown, Inbox, Layers, Loader2, RefreshCw, Replace, X } from 'lucide-react';

import { htmlToMarkdown } from '../import/importFromUrl';
import type { DraftItem, DraftNewsItem } from '../../services/wechatDraft';

/**
 * 查看公众号草稿箱：列出草稿（封面、标题、作者、修改时间、摘要），可以看正文、导入成新文章、
 * 或者用当前文章覆盖某一篇。交互参考 Mars 编辑器的草稿箱（whyubel1eve/Mars-Editor-APP，MIT License）。
 * 读草稿要用公众号接口，只有桌面版能用。
 */

const PAGE_SIZE = 10;

interface Row {
  mediaId: string;
  index: number;
  /** 这篇草稿里有几篇图文（多图文草稿不能整篇覆盖） */
  count: number;
  updateTime: number;
  article: DraftNewsItem;
}

interface Props {
  /** 用当前文章覆盖这篇草稿：外层记下 mediaId 再打开推送窗口 */
  onOverwrite: (mediaId: string, appId: string) => void;
  /** 把草稿正文导入成一篇新文章 */
  onImport: (title: string, markdown: string) => void;
  /** 还没填公众号凭据时，去填 */
  onOpenSettings: () => void;
  onClose: () => void;
}

const formatTime = (seconds: number) =>
  seconds ? new Date(seconds * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

function toRows(items: DraftItem[]): Row[] {
  return items.flatMap((item) => item.articles.map((article, index) => ({
    mediaId: item.mediaId,
    index,
    count: item.articles.length,
    updateTime: item.updateTime,
    article,
  })));
}

/** 正文放进沙箱 iframe 里看；公众号图片防盗链，不带 Referer 才能显示 */
function previewDocument(article: DraftNewsItem): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">
<style>body{margin:0;padding:20px 16px 40px;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1f2329;line-height:1.75;font-size:15px}img{max-width:100%!important;height:auto!important}h1.t{font-size:21px;line-height:1.4;margin:0 0 8px}p.m{color:#8a8f99;font-size:13px;margin:0 0 20px}</style>
</head><body><h1 class="t">${escapeHtml(article.title)}</h1><p class="m">${escapeHtml(article.author)}</p>${article.content}</body></html>`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export function DraftBoxModal({ onOverwrite, onImport, onOpenSettings, onClose }: Props) {
  const bridge = typeof window !== 'undefined' ? window.gzhDesktop?.wechat ?? null : null;
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [appId, setAppId] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const [viewing, setViewing] = useState<DraftNewsItem | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(async (from: number) => {
    if (!bridge) return;
    setBusy(true);
    setError('');
    const result = await bridge.listDrafts(from, PAGE_SIZE);
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setOffset(from);
    setTotal(result.data.total);
    setRows(toRows(result.data.items));
  }, [bridge]);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.getCredentials().then((info) => {
      if (!alive) return;
      const ok = info.ok && info.data.configured;
      setConfigured(ok);
      if (info.ok) setAppId(info.data.appId ?? '');
      if (ok) void load(0);
    });
    return () => { alive = false; };
  }, [bridge, load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (viewing) setViewing(null); else onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewing, onClose]);

  /** 列表不带正文，看 / 导入时按 media_id 取这一篇 */
  const withBody = async (row: Row, then: (article: DraftNewsItem) => void) => {
    if (!bridge) return;
    const key = `${row.mediaId}:${row.index}`;
    setOpening(key);
    setError('');
    const result = await bridge.getDraft(row.mediaId);
    setOpening(null);
    if (!result.ok) { setError(result.error); return; }
    const article = result.data[row.index];
    if (!article) { setError('这篇草稿已经不在了，刷新一下列表。'); return; }
    then(article);
  };

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.floor(offset / PAGE_SIZE) + 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="draft-box-title" className="flex h-[min(640px,calc(100dvh-2rem))] w-[640px] max-w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {viewing ? (
              <button type="button" onClick={() => setViewing(null)} aria-label="返回列表" className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-800"><ArrowLeft className="h-4.5 w-4.5" /></button>
            ) : <Layers className="h-5 w-5 text-emerald-600" />}
            <div className="min-w-0">
              <h2 id="draft-box-title" className="truncate text-[13px] font-semibold text-gray-900">{viewing ? viewing.title || '无标题' : '公众号草稿箱'}</h2>
              {!viewing && <p className="text-[12px] text-gray-400">{total > 0 ? `共 ${total} 篇 · 最新的在前` : '存在公众号后台「内容与互动 → 草稿箱」里的文章'}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1">
            {viewing?.url && (
              <a href={viewing.url} target="_blank" rel="noreferrer" title="在浏览器里打开预览链接" className="rounded-lg grid h-7 w-7 place-items-center p-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><ExternalLink className="h-4 w-4" /></a>
            )}
            {!viewing && configured && (
              <button type="button" onClick={() => void load(offset)} disabled={busy} title="刷新" aria-label="刷新" className="rounded-lg grid h-7 w-7 place-items-center p-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40"><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /></button>
            )}
            <button type="button" onClick={onClose} aria-label="关闭" className="rounded-lg grid h-7 w-7 place-items-center p-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><X className="h-5 w-5" /></button>
          </div>
        </header>

        {viewing ? (
          <iframe title="草稿正文" sandbox="" referrerPolicy="no-referrer" srcDoc={previewDocument(viewing)} className="min-h-0 flex-1 bg-white" />
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {!bridge ? (
              <Empty title="草稿箱需要桌面版" line="读取草稿箱要用公众号接口，网页里调不了。请用萝卜排版桌面版。" />
            ) : configured === false ? (
              <Empty title="还没填公众号凭据" line="填好 AppID、AppSecret 并把出口 IP 加进白名单，就能读到草稿箱。">
                <button type="button" onClick={onOpenSettings} className="mt-3 rounded-lg bg-emerald-600 px-4 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700">去填写</button>
              </Empty>
            ) : rows === null ? (
              <div className="space-y-2.5" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex gap-3 rounded-xl border border-gray-100 p-3">
                    <div className="h-14 w-14 shrink-0 animate-pulse rounded-lg bg-gray-100" />
                    <div className="flex-1 space-y-2 pt-1"><div className="h-3 w-2/3 animate-pulse rounded bg-gray-100" /><div className="h-2.5 w-1/3 animate-pulse rounded bg-gray-100" /></div>
                  </div>
                ))}
              </div>
            ) : rows.length === 0 ? (
              <Empty title="草稿箱是空的" line="点「推草稿」推过去的文章会出现在这里。" />
            ) : (
              <ul className="space-y-2.5">
                {rows.map((row) => {
                  const key = `${row.mediaId}:${row.index}`;
                  const loading = opening === key;
                  return (
                    <li key={key} className="flex gap-3 rounded-xl border border-gray-100 p-3 transition-colors hover:border-gray-200">
                      {row.article.thumbUrl ? (
                        <img src={row.article.thumbUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-14 w-14 shrink-0 rounded-lg bg-gray-100 object-cover" />
                      ) : <div className="h-14 w-14 shrink-0 rounded-lg bg-gray-100" aria-hidden="true" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {row.count > 1 && <span className="shrink-0 rounded bg-gray-100 px-1 text-[11px] text-gray-500">第 {row.index + 1} 篇</span>}
                          <span className="truncate text-[13px] font-semibold text-gray-900">{row.article.title || '无标题'}</span>
                        </div>
                        <div className="mt-0.5 text-[12px] text-gray-400">{[row.article.author, formatTime(row.updateTime)].filter(Boolean).join(' · ')}</div>
                        {row.article.digest && <div className="mt-1 line-clamp-1 text-[12px] text-gray-500">{row.article.digest}</div>}
                        {confirming === key ? (
                          <div className="mt-2 flex items-center gap-2 text-[12px] text-amber-700">
                            用当前文章覆盖这篇草稿？
                            <button type="button" onClick={() => { setConfirming(null); onOverwrite(row.mediaId, appId); }} className="rounded-md bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-700">覆盖</button>
                            <button type="button" onClick={() => setConfirming(null)} className="rounded-md px-2 py-0.5 text-gray-500 hover:bg-gray-100">取消</button>
                          </div>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <button type="button" disabled={loading} onClick={() => void withBody(row, setViewing)} className={chip}>
                              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Inbox className="h-3 w-3" />}查看
                            </button>
                            <button type="button" disabled={loading} onClick={() => void withBody(row, (article) => onImport(article.title || '草稿', htmlToMarkdown(article.content)))} className={chip} title="把草稿正文转成 Markdown，存成一篇新文章">
                              <FileDown className="h-3 w-3" />导入为新文章
                            </button>
                            {row.count === 1 && (
                              <button type="button" onClick={() => setConfirming(key)} className={chip} title="用编辑器里的当前文章替换这篇草稿">
                                <Replace className="h-3 w-3" />用当前文章覆盖
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {!viewing && (error || (rows && total > PAGE_SIZE)) && (
          <footer className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-2.5 text-[12px]">
            <span className="min-w-0 truncate text-red-600" role={error ? 'alert' : undefined}>{error}</span>
            {rows && total > PAGE_SIZE && (
              <div className="flex shrink-0 items-center gap-2 text-gray-500">
                <button type="button" onClick={() => void load(offset - PAGE_SIZE)} disabled={busy || offset <= 0} className={chip}>上一页</button>
                <span>{page} / {pages}</span>
                <button type="button" onClick={() => void load(offset + PAGE_SIZE)} disabled={busy || offset + PAGE_SIZE >= total} className={chip}>下一页</button>
              </div>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}

const chip = 'inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-[12px] text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50';

function Empty({ title, line, children }: { title: string; line: string; children?: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <Layers className="h-8 w-8 text-gray-300" />
      <p className="mt-3 text-[13px] font-semibold text-gray-700">{title}</p>
      <p className="mt-1 max-w-sm text-[12px] leading-5 text-gray-400">{line}</p>
      {children}
    </div>
  );
}
