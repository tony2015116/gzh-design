import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, CornerDownLeft, Search, X } from 'lucide-react';
import { SYNTAX_DATA } from '../../features/editor/syntaxSnippets';

interface CheatsheetModalProps {
  onClose: () => void;
  /** 插到编辑器光标处；不给就只能复制 */
  onInsert?: (code: string) => void;
  /** 用当前主题渲染一段 Markdown，展示「效果」 */
  renderPreview?: (markdown: string, elementId: string) => React.ReactNode;
}

type Item = (typeof SYNTAX_DATA)[number]['items'][number];

const matches = (item: Item, category: string, query: string) =>
  !query || `${category}\n${item.name}\n${item.desc}\n${item.code}`.toLowerCase().includes(query);

/**
 * 语法速查：左边按类别跳转，右边每条是「语法 → 效果」。
 * 效果用当前主题实时渲染，看到的就是贴进文章后的样子；语法可以复制，也可以直接插到光标处。
 */
export const CheatsheetModal: React.FC<CheatsheetModalProps> = ({ onClose, onInsert, renderPreview }) => {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string>(SYNTAX_DATA[0]?.category ?? '');
  const [copied, setCopied] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lockUntil = useRef(0);

  const q = query.trim().toLowerCase();
  const sections = useMemo(
    () => SYNTAX_DATA.map((section) => ({ ...section, items: section.items.filter((item) => matches(item, section.category, q)) })).filter((section) => section.items.length),
    [q],
  );
  const total = sections.reduce((sum, section) => sum + section.items.length, 0);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 滚动时高亮左边当前所在的类别
  const onScroll = () => {
    const body = bodyRef.current;
    if (!body || Date.now() < lockUntil.current) return;
    const top = body.getBoundingClientRect().top + 80;
    let current = sections[0]?.category ?? '';
    for (const node of body.querySelectorAll<HTMLElement>('[data-category]')) {
      if (node.getBoundingClientRect().top <= top) current = node.dataset.category!;
    }
    setActive(current);
  };

  const jump = (category: string) => {
    const node = bodyRef.current?.querySelector<HTMLElement>(`[data-category="${CSS.escape(category)}"]`);
    lockUntil.current = Date.now() + 900;
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActive(category);
  };

  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(null), 1800);
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
      window.setTimeout(() => setCopied((value) => (value === code ? null : value)), 1600);
    } catch {
      flash('复制失败，请检查剪贴板权限。');
    }
  };

  const insert = (item: Item) => {
    onInsert?.(item.code);
    flash(`已插入「${item.name}」`);
  };

  let previewIndex = 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm animate-in fade-in duration-150" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="cheatsheet-title" className="flex h-[min(86vh,820px)] w-[min(1040px,100%)] flex-col overflow-hidden rounded-[20px] bg-white shadow-2xl ring-1 ring-black/5 animate-in zoom-in-95 duration-150">
        {/* 顶栏：标题、搜索、关闭 */}
        <header className="flex flex-none items-center gap-4 border-b border-gray-100 px-5 py-3">
          <h2 id="cheatsheet-title" className="shrink-0 text-[15px] font-bold text-gray-900">语法速查</h2>
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索语法，比如 引用、表格、卡片、:::"
              aria-label="搜索语法"
              className="h-[30px] w-full max-w-[360px] rounded-lg border border-gray-200 bg-gray-50 pl-8 pr-3 text-[13px] text-gray-800 outline-none placeholder:text-gray-400 focus:border-emerald-500 focus:bg-white"
            />
          </label>
          <span className="hidden shrink-0 text-[12px] text-gray-400 sm:inline">{q ? `找到 ${total} 条` : `共 ${total} 条`}</span>
          <button type="button" onClick={onClose} aria-label="关闭语法速查" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg p-0 text-gray-500 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* 左：类别 */}
          <nav aria-label="语法类别" className="hidden w-[168px] flex-none overflow-y-auto border-r border-gray-100 p-2 md:block">
            {sections.map((section) => (
              <button
                key={section.category}
                type="button"
                onClick={() => jump(section.category)}
                className={`flex h-[30px] w-full items-center justify-between rounded-lg px-2.5 text-left text-[13px] transition-colors ${active === section.category ? 'bg-emerald-50 font-semibold text-emerald-700' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <span className="truncate">{section.category}</span>
                <span className="ml-2 text-[11px] font-normal text-gray-400">{section.items.length}</span>
              </button>
            ))}
          </nav>

          {/* 右：语法 → 效果 */}
          <div ref={bodyRef} onScroll={onScroll} className="min-w-0 flex-1 overflow-y-auto px-5 pb-6">
            {!sections.length && (
              <p className="py-16 text-center text-[13px] text-gray-400">没有找到「{query}」相关的语法，换个词试试。</p>
            )}
            {sections.map((section) => (
              <section key={section.category} data-category={section.category} className="scroll-mt-0">
                <h3 className="mt-5 border-b border-gray-100 pb-2 text-[12px] font-semibold text-gray-500">
                  {section.category}
                </h3>
                <div>
                  {section.items.map((item, index) => {
                    const id = `cheatsheet-preview-${previewIndex++}`;
                    return (
                      <article key={item.name} className={`py-4 ${index ? 'border-t border-gray-100' : ''}`}>
                        <div className="mb-2 flex items-baseline gap-2">
                          <h4 className="shrink-0 text-[13px] font-semibold text-gray-900">{item.name}</h4>
                          <p className="min-w-0 text-[12px] leading-5 text-gray-500">{item.desc}</p>
                        </div>
                        <div className={`grid gap-3 ${renderPreview ? 'lg:grid-cols-2' : ''}`}>
                          {/* 语法 */}
                          <div className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
                            <div className="flex h-7 flex-none items-center justify-between border-b border-gray-200 pl-3 pr-1">
                              <span className="text-[11px] text-gray-400">Markdown</span>
                              <div className="flex gap-0.5">
                                {onInsert && (
                                  <button type="button" onClick={() => insert(item)} title="插到光标处" aria-label={`插入${item.name}`} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-gray-500 hover:bg-white hover:text-emerald-700">
                                    <CornerDownLeft className="h-3 w-3" />插入
                                  </button>
                                )}
                                <button type="button" onClick={() => void copy(item.code)} title="复制语法" aria-label={`复制${item.name}的语法`} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-gray-500 hover:bg-white hover:text-emerald-700">
                                  {copied === item.code ? <><Check className="h-3 w-3 text-emerald-600" />已复制</> : <><Copy className="h-3 w-3" />复制</>}
                                </button>
                              </div>
                            </div>
                            <pre className="max-h-[260px] flex-1 overflow-auto px-3 py-2.5 font-mono text-[12px] leading-[1.7] text-gray-800"><code>{item.code}</code></pre>
                          </div>
                          {/* 效果：文章本来就是白底，这里固定白底，和公众号里一致 */}
                          {renderPreview && (
                            <div className="cheatsheet-paper relative min-w-0 overflow-hidden rounded-lg border border-gray-200" style={{ background: '#fff' }}>
                              <span className="pointer-events-none absolute left-3 top-1.5 z-10 text-[11px]" style={{ color: '#9aa69e', background: '#ffffffd9' }}>效果</span>
                              <div className="max-h-[260px] overflow-auto px-3 py-2">{renderPreview(item.code, id)}</div>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>

        <footer className="flex flex-none items-center justify-between gap-3 border-t border-gray-100 px-5 py-2.5 text-[12px] text-gray-500">
          <span>效果按当前主题实时渲染。{onInsert ? '点「插入」放到光标处，或复制后自己粘贴。' : '复制后粘贴到编辑器即可。'}</span>
          {notice && <span role="status" className="shrink-0 font-medium text-emerald-700">{notice}</span>}
        </footer>
      </div>
    </div>
  );
};
