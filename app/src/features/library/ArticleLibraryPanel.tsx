import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, FilePlus2, Pencil, Search, Trash2, X } from 'lucide-react';
import { countVersionChars, formatTime, markdownFileName, type Article } from './libraryModel';

function downloadMarkdown(article: Article) {
  const url = URL.createObjectURL(new Blob([article.markdown], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = markdownFileName(article.title);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Props {
  articles: Article[];
  currentId?: string;
  error?: string;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onRename: (id: string, title: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

/** 左侧抽屉：文章列表。点一篇打开，悬停显示重命名 / 复制 / 删除。 */
export function ArticleLibraryPanel({ articles, currentId, error, onOpen, onCreate, onRename, onDuplicate, onDelete, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editingId) { event.preventDefault(); onClose(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editingId, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter((article) => article.title.toLowerCase().includes(q) || article.markdown.toLowerCase().includes(q));
  }, [articles, query]);

  const startRename = (article: Article) => {
    setEditingId(article.id);
    setDraftTitle(article.title);
    setConfirmDeleteId(null);
  };
  const commitRename = () => {
    if (editingId) onRename(editingId, draftTitle);
    setEditingId(null);
  };

  return (
    <div className="fixed inset-0 z-40" role="presentation">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <aside data-ui-surface role="dialog" aria-modal="true" aria-label="我的文章" className="absolute bottom-0 left-0 top-0 flex w-[360px] max-w-[92vw] flex-col border-r border-gray-200 bg-white shadow-2xl animate-in slide-in-from-left duration-200">
        <header className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
          <div>
            <h2 className="text-base font-semibold text-gray-900">我的文章</h2>
            <p className="mt-0.5 text-xs text-gray-400">共 {articles.length} 篇，都保存在这台电脑上</p>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={onCreate} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700">
              <FilePlus2 className="h-4 w-4" />新建
            </button>
            <button type="button" onClick={onClose} aria-label="关闭文章列表" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><X className="h-4 w-4" /></button>
          </div>
        </header>
        <div className="px-4 pb-3">
          <label className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm">
            <Search className="h-4 w-4 text-gray-400" />
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索标题或正文" aria-label="搜索文章" className="min-w-0 flex-1 bg-transparent text-gray-700 outline-none" />
          </label>
        </div>
        {error && <p className="mx-4 mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs leading-5 text-red-600">文章库打不开：{error}。当前文章仍会自动保存，但不能切换和查看历史版本。</p>}
        <ul className="flex-1 overflow-y-auto px-2 pb-4">
          {filtered.map((article) => {
            const active = article.id === currentId;
            const editing = editingId === article.id;
            const confirming = confirmDeleteId === article.id;
            return (
              <li key={article.id}>
                <div className={`group relative flex items-start gap-2 rounded-lg px-3 py-2.5 ${active ? 'bg-emerald-50' : 'hover:bg-gray-50'}`}>
                  {active && <span className="absolute bottom-2 left-0 top-2 w-[3px] rounded-full bg-emerald-500" />}
                  {editing ? (
                    <input
                      autoFocus
                      value={draftTitle}
                      onChange={(event) => setDraftTitle(event.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitRename();
                        if (event.key === 'Escape') { event.stopPropagation(); setEditingId(null); }
                      }}
                      aria-label="文章标题"
                      placeholder="留空则跟随正文第一行"
                      className="min-w-0 flex-1 rounded-md border border-emerald-300 px-2 py-1 text-sm text-gray-800 outline-none"
                    />
                  ) : (
                    <button type="button" onClick={() => onOpen(article.id)} className="min-w-0 flex-1 text-left" aria-current={active ? 'true' : undefined}>
                      <span className={`block truncate text-sm ${active ? 'font-semibold text-emerald-800' : 'font-medium text-gray-800'}`}>{article.title}</span>
                      <span className="mt-0.5 block text-xs text-gray-400">{formatTime(article.updatedAt)} · {countVersionChars(article.markdown).toLocaleString()} 字</span>
                    </button>
                  )}
                  {!editing && (
                    <div className={`flex shrink-0 items-center gap-0.5 ${confirming ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`}>
                      {confirming ? (
                        <>
                          <button type="button" onClick={() => { setConfirmDeleteId(null); onDelete(article.id); }} className="rounded-md bg-red-500 px-2 py-1 text-xs font-medium text-white hover:bg-red-600">确认删除</button>
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-gray-100">取消</button>
                        </>
                      ) : (
                        <>
                          <button type="button" title="重命名" aria-label={`重命名「${article.title}」`} onClick={() => startRename(article)} className="rounded-md p-1.5 text-gray-400 hover:bg-white hover:text-gray-700"><Pencil className="h-3.5 w-3.5" /></button>
                          <button type="button" title="下载 .md 文件" aria-label={`下载「${article.title}」`} onClick={() => downloadMarkdown(article)} className="rounded-md p-1.5 text-gray-400 hover:bg-white hover:text-gray-700"><Download className="h-3.5 w-3.5" /></button>
                          <button type="button" title="复制一份" aria-label={`复制「${article.title}」`} onClick={() => onDuplicate(article.id)} className="rounded-md p-1.5 text-gray-400 hover:bg-white hover:text-gray-700"><Copy className="h-3.5 w-3.5" /></button>
                          <button type="button" title="删除" aria-label={`删除「${article.title}」`} onClick={() => setConfirmDeleteId(article.id)} className="rounded-md p-1.5 text-gray-400 hover:bg-white hover:text-red-500"><Trash2 className="h-3.5 w-3.5" /></button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
          {!filtered.length && <li className="px-3 py-10 text-center text-sm text-gray-400">{query ? '没有找到匹配的文章' : '还没有文章'}</li>}
        </ul>
        <footer className="border-t border-gray-100 px-4 py-2.5 text-[11px] leading-5 text-gray-400">删除的文章连同历史版本一起删除，不能恢复。重要文章可以点下载按钮存成 .md 文件备份。</footer>
      </aside>
    </div>
  );
}
