import { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, ListChecks } from 'lucide-react';
import { blockingIssues, type PublishIssue, type PublishReport } from './publishChecks';

interface Props {
  report: PublishReport;
  onJump: (line: number) => void;
  /** 清单往哪边展开：放在编辑区底部时向上 */
  placement?: 'up' | 'down';
}

const ICON = {
  error: <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />,
  warning: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />,
  info: <Info className="h-4 w-4 shrink-0 text-sky-500" />,
};

/** 编辑区底部状态栏：字数、阅读时长、待检查项；点开看清单（placement=up 时向上展开），点某一项跳到对应行。 */
export function PublishCheck({ report, onJump, placement = 'down' }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const blocking = blockingIssues(report);
  const hasError = report.issues.some((issue) => issue.level === 'error');
  const tips = report.issues.length - blocking.length;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const renderIssue = (issue: PublishIssue) => (
    <li key={issue.id}>
      <button
        type="button"
        disabled={!issue.line}
        onClick={() => issue.line && onJump(issue.line)}
        className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left enabled:hover:bg-gray-50"
      >
        <span className="mt-0.5">{ICON[issue.level]}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-[13px] font-medium text-gray-800">{issue.title}</span>
            {issue.line && <span className="shrink-0 text-[11px] text-gray-400">第 {issue.line} 行 ›</span>}
          </span>
          {issue.detail && <span className="mt-0.5 block text-xs leading-5 text-gray-500">{issue.detail}</span>}
        </span>
      </button>
    </li>
  );

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="发布前检查"
        className={`wb-check-chip${hasError ? ' is-error' : blocking.length ? ' is-warning' : ' is-ok'}`}
        title="发布前检查"
      >
        <span className="wb-check-stats">{report.stats.chars.toLocaleString()} 字 · 约 {report.stats.minutes} 分钟</span>
        {blocking.length ? (
          <span className="wb-check-badge">{hasError ? <AlertCircle size={13} /> : <AlertTriangle size={13} />}{blocking.length} 项待检查</span>
        ) : (
          <span className="wb-check-badge"><CheckCircle2 size={13} />可以发布</span>
        )}
      </button>
      {open && (
        <div data-ui-surface className={`wb-control-popover absolute right-0 ${placement === 'up' ? 'bottom-9' : 'top-10'} z-50 w-[380px] max-w-[calc(100vw-24px)] rounded-2xl border border-gray-200 bg-white p-3 shadow-2xl shadow-gray-900/15`}>
          <div className="flex items-center gap-2 px-2.5 pb-2 pt-1">
            <ListChecks className="h-4 w-4 text-emerald-600" />
            <span className="text-[13px] font-semibold text-gray-900">发布前检查</span>
            <span className="ml-auto text-[11px] text-gray-400">{report.stats.images} 张图 · {report.stats.externalLinks} 个外链</span>
          </div>
          {report.issues.length === 0 ? (
            <p className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-3 text-[13px] text-emerald-700"><CheckCircle2 className="h-4 w-4" />没有发现问题，可以发布了。</p>
          ) : (
            <ul className="max-h-[min(460px,calc(100dvh-160px))] overflow-y-auto">
              {blocking.map(renderIssue)}
              {tips > 0 && <li className="px-2.5 pb-1 pt-2.5 text-[11px] font-medium text-gray-400">提示（不影响发布）</li>}
              {report.issues.filter((issue) => issue.level === 'info').map(renderIssue)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
