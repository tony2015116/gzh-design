import { useEffect, useMemo, useState, type ReactNode } from 'react';
import MarkdownIt from 'markdown-it';
import { ArrowDownToLine, ArrowUpToLine, Check, Copy, Sparkles, X } from 'lucide-react';
import { splitOutputSegments } from '../../skills/skillFormat';

// html: false 会转义模型输出里的任何 HTML 标签，组件写法（<CoverCard> 等）以纯文本显示，不会被执行
const resultMarkdown = new MarkdownIt({ html: false, linkify: false, breaks: true });

interface SkillResultModalProps {
  title: string;
  output: string;
  feedback?: ReactNode;
  onInsert: (text: string, position: 'start' | 'end') => void;
  onClose: () => void;
}

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-300"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
      {copied ? '已复制' : label}
    </button>
  );
}

export function SkillResultModal({ title, output, feedback, onInsert, onClose }: SkillResultModalProps) {
  const segments = useMemo(() => splitOutputSegments(output), [output]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="skill-result-title">
      <div data-ui-surface className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/70 bg-white shadow-[0_34px_90px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-600 text-white"><Sparkles className="h-5 w-5" /></div>
            <div>
              <h2 id="skill-result-title" className="text-[15px] font-semibold text-slate-900">{title}</h2>
              <p className="mt-1 text-xs text-slate-500">挑选需要的内容复制使用；代码块里的组件可以直接插入正文。</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-[13px] leading-7 text-slate-700">
          {segments.map((segment, index) => segment.kind === 'markdown' ? (
            <div
              key={index}
              className="[&_blockquote]:my-2 [&_blockquote]:border-l-4 [&_blockquote]:border-sky-200 [&_blockquote]:pl-3 [&_blockquote]:font-medium [&_blockquote]:text-slate-900 [&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-[13px] [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h3]:mt-4 [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_strong]:text-slate-900 [&_ul]:list-disc [&_ul]:pl-5"
              dangerouslySetInnerHTML={{ __html: resultMarkdown.render(segment.text) }}
            />
          ) : (
            <div key={index} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
              <div className="flex flex-wrap items-center justify-end gap-1.5 border-b border-slate-200 px-3 py-2">
                <CopyButton text={segment.text} />
                <button type="button" onClick={() => onInsert(segment.text, 'start')} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-300">
                  <ArrowUpToLine className="h-3 w-3" />插到开头
                </button>
                <button type="button" onClick={() => onInsert(segment.text, 'end')} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-300">
                  <ArrowDownToLine className="h-3 w-3" />插到末尾
                </button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap px-4 py-3 font-mono text-xs leading-6 text-slate-800">{segment.text}</pre>
            </div>
          ))}
        </div>

        {feedback && <div className="border-t border-slate-200 px-6 py-3">{feedback}</div>}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <CopyButton text={output} label="复制全部" />
          <button type="button" onClick={onClose} className="rounded-full bg-slate-900 px-4 h-[30px] py-0 text-xs font-medium text-white hover:bg-slate-700">完成</button>
        </div>
      </div>
    </div>
  );
}
