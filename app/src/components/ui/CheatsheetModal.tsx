import React, { useState } from 'react';
import { X, Copy, Check } from 'lucide-react';
import { SYNTAX_DATA } from '../../features/editor/syntaxSnippets';

interface CheatsheetModalProps {
  onClose: () => void;
}


export const CheatsheetModal: React.FC<CheatsheetModalProps> = ({ onClose }) => {
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setCopyError(null);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setCopyError('复制失败，请检查浏览器剪贴板权限。');
      setTimeout(() => setCopyError(null), 2600);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[radial-gradient(circle_at_top,rgba(16,185,129,0.14),transparent_28%),rgba(15,23,42,0.34)] p-4 backdrop-blur-md animate-in fade-in duration-200">
      <div data-ui-surface className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-[30px] border border-white/70 bg-[linear-gradient(135deg,rgba(255,255,255,0.98),rgba(248,250,252,0.94))] shadow-[0_34px_90px_rgba(15,23,42,0.20)] animate-in zoom-in-95 duration-200">
        <div className="relative flex-none border-b border-slate-200/80 px-6 py-5">
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,rgba(16,185,129,0.10),rgba(14,165,233,0.06),transparent)]" />
          <div className="relative flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.24em] text-emerald-600">
                Markdown Guide
              </div>
              <h2 className="mt-2 text-[15px] font-bold text-slate-900">排版语法速查表</h2>
              <p className="mt-2 text-[13px] leading-6 text-slate-500">
                完整收录当前支持的标题、文字、列表、内容块、图片和高级组件。
              </p>
            </div>

            <button
              onClick={onClose}
              className="rounded-full bg-white/80 grid h-7 w-7 place-items-center p-0 text-slate-400 transition-colors hover:bg-white hover:text-slate-700"
              title="关闭"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-[linear-gradient(180deg,rgba(248,250,252,0.78),rgba(255,255,255,0.62))] px-6 py-6">
          {copyError && (
            <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700 shadow-sm">
              {copyError}
            </div>
          )}

          <div className="space-y-8">
            {SYNTAX_DATA.map((section) => (
              <section key={section.category}>
                <div className="mb-4 flex items-center gap-3">
                  <div className="h-px flex-1 bg-gradient-to-r from-emerald-200 to-transparent" />
                  <h3 className="text-[13px] font-semibold tracking-[0.18em] text-slate-700">{section.category}</h3>
                  <div className="h-px flex-1 bg-gradient-to-l from-sky-200 to-transparent" />
                </div>

                <div className="space-y-4">
                  {section.items.map((item) => (
                    <div
                      key={item.name}
                      className="rounded-[24px] border border-white/80 bg-white/90 p-5 shadow-[0_16px_40px_rgba(15,23,42,0.06)] transition-transform duration-200 hover:-translate-y-0.5"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h4 className="text-[13px] font-semibold text-emerald-700">{item.name}</h4>
                          <p className="mt-1 text-[13px] leading-6 text-slate-500">{item.desc}</p>
                        </div>

                        <button
                          onClick={() => handleCopy(item.code)}
                          className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-slate-50 px-3 h-[30px] py-0 text-xs font-medium text-slate-600 transition-colors hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700"
                        >
                          {copiedCode === item.code ? (
                            <>
                              <Check className="mr-1.5 h-3.5 w-3.5" />
                              已复制
                            </>
                          ) : (
                            <>
                              <Copy className="mr-1.5 h-3.5 w-3.5" />
                              复制语法
                            </>
                          )}
                        </button>
                      </div>

                      <div className="mt-4 overflow-x-auto rounded-2xl bg-[#162033] p-4 shadow-inner">
                        <code className="whitespace-pre text-xs leading-6 text-slate-100">{item.code}</code>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>

        <div className="flex-none border-t border-slate-200/70 bg-white/90 px-6 py-4">
          <p className="text-center text-[13px] text-slate-500">
            复制后直接粘贴到左侧编辑器即可。所有语法都支持实时预览，不需要额外保存。
          </p>
        </div>
      </div>
    </div>
  );
};
