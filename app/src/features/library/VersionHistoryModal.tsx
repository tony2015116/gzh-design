import { useEffect, useMemo, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import { diffLines } from '../../ai/aiOutputCheck';
import { countVersionChars, formatTime, type ArticleVersion } from './libraryModel';

interface Props {
  title: string;
  currentMarkdown: string;
  load: () => Promise<ArticleVersion[]>;
  onRestore: (version: ArticleVersion) => void;
  onClose: () => void;
}

const clipLine = (text: string) => (text.length > 160 ? `${text.slice(0, 160)}…` : text);

/** 历史版本：左边版本列表，右边和当前正文的差异；恢复前会把当前内容也存成一个版本。 */
export function VersionHistoryModal({ title, currentMarkdown, load, onRestore, onClose }: Props) {
  const [versions, setVersions] = useState<ArticleVersion[] | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    load().then((list) => {
      if (cancelled) return;
      setVersions(list);
      setSelectedId(list[0]?.id ?? null);
    }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const selected = versions?.find((version) => version.id === selectedId) ?? null;
  const diff = useMemo(() => (selected ? diffLines(selected.markdown, currentMarkdown) : null), [selected, currentMarkdown]);
  const changed = diff?.filter((line) => line.kind !== 'same').length ?? 0;
  const currentChars = countVersionChars(currentMarkdown);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm" role="presentation" onClick={onClose}>
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="version-history-title" onClick={(event) => event.stopPropagation()} className="flex h-[min(720px,calc(100dvh-2rem))] w-[960px] max-w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <History className="h-5 w-5 shrink-0 text-emerald-600" />
            <div className="min-w-0">
              <h2 id="version-history-title" className="truncate text-[13px] font-semibold text-gray-900">历史版本 · {title}</h2>
              <p className="text-xs text-gray-400">编辑时每 10 分钟自动存一版；AI 改写、导入、恢复之前也会各存一版。每篇最多保留 50 版。</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭历史版本" className="rounded-lg grid h-7 w-7 place-items-center p-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700"><X className="h-5 w-5" /></button>
        </header>
        <div className="flex min-h-0 flex-1">
          <ul className="w-[260px] shrink-0 overflow-y-auto border-r border-gray-100 p-2" aria-label="版本列表">
            {error && <li className="p-3 text-xs text-red-600">{error}</li>}
            {versions === null && !error && <li className="p-3 text-[13px] text-gray-400">正在读取…</li>}
            {versions?.length === 0 && <li className="p-3 text-[13px] leading-6 text-gray-400">还没有历史版本。继续编辑，10 分钟后会自动存第一版。</li>}
            {versions?.map((version) => {
              const delta = currentChars - version.chars;
              return (
                <li key={version.id}>
                  <button type="button" onClick={() => setSelectedId(version.id)} aria-pressed={version.id === selectedId} className={`w-full rounded-lg px-3 py-2 text-left ${version.id === selectedId ? 'bg-emerald-50' : 'hover:bg-gray-50'}`}>
                    <span className="block text-[13px] font-medium text-gray-800">{formatTime(version.savedAt)}</span>
                    <span className="mt-0.5 block text-xs text-gray-400">{version.label} · {version.chars.toLocaleString()} 字{delta !== 0 && <span className={delta > 0 ? ' text-emerald-600' : ' text-rose-500'}>（现在{delta > 0 ? '多' : '少'} {Math.abs(delta)}）</span>}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <section className="flex min-w-0 flex-1 flex-col">
            {selected ? (
              <>
                <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-2.5">
                  <p className="text-xs text-gray-500">
                    {changed === 0 ? '和当前正文完全一样' : <>和当前正文相比：<span className="text-rose-500">红色</span>是这个版本有、现在没有的；<span className="text-emerald-600">绿色</span>是现在新加的。</>}
                  </p>
                  <button type="button" disabled={changed === 0} onClick={() => onRestore(selected)} className="flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
                    <RotateCcw className="h-4 w-4" />恢复这个版本
                  </button>
                </div>
                <div className="flex-1 overflow-auto px-4 py-3 font-mono text-xs leading-6">
                  {diff ? diff.map((line, index) => (
                    <div key={index} className={line.kind === 'removed' ? 'bg-rose-50 text-rose-700' : line.kind === 'added' ? 'bg-emerald-50 text-emerald-700' : 'text-gray-500'}>
                      <span className="mr-2 inline-block w-3 select-none text-gray-300">{line.kind === 'removed' ? '−' : line.kind === 'added' ? '+' : ''}</span>
                      {clipLine(line.text) || ' '}
                    </div>
                  )) : <pre className="whitespace-pre-wrap text-gray-600">{selected.markdown}</pre>}
                </div>
              </>
            ) : <p className="m-auto text-[13px] text-gray-400">选择左边的一个版本查看</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
