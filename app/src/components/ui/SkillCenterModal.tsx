import { useEffect, useRef, useState } from 'react';
import { FileUp, Loader2, Play, Puzzle, Trash2, X } from 'lucide-react';
import type { SkillEntry } from '../../skills/registry';
import type { SkillOutputMode } from '../../skills/skillFormat';

interface SkillCenterModalProps {
  skills: SkillEntry[];
  runningId: string | null;
  onRun: (entry: SkillEntry) => void;
  onImport: (file: File) => Promise<void>;
  onRemove: (entry: SkillEntry) => void;
  onSetOutput: (entry: SkillEntry, output: SkillOutputMode) => void;
  onClose: () => void;
}

const OUTPUT_LABEL: Record<SkillOutputMode, string> = { rewrite: '改写全文', panel: '生成内容' };

export function SkillCenterModal({ skills, runningId, onRun, onImport, onRemove, onSetOutput, onClose }: SkillCenterModalProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const builtin = skills.filter((entry) => entry.builtin);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  const imported = skills.filter((entry) => !entry.builtin);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setImportError('');
    try {
      await onImport(file);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : '导入失败，请检查文件。');
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const renderSkill = (entry: SkillEntry) => {
    const running = runningId === entry.id;
    return (
      <li key={entry.id} className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">{entry.skill.displayName}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${entry.output === 'rewrite' ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}>
                {OUTPUT_LABEL[entry.output]}
              </span>
              {entry.skill.version && <span className="text-[11px] text-slate-400">v{entry.skill.version}</span>}
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-slate-500" title={entry.skill.description}>
              {entry.skill.description || '没有描述'}
            </p>
            {!entry.builtin && (
              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                <span>{entry.fileName}{entry.references.length > 0 ? ` · 含 ${entry.references.length} 份参考资料` : ''}</span>
                {!entry.skill.outputDeclared && (
                  <label className="flex items-center gap-1 text-slate-500">
                    结果形式
                    <select
                      value={entry.output}
                      onChange={(event) => onSetOutput(entry, event.target.value as SkillOutputMode)}
                      className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px]"
                    >
                      <option value="panel">生成内容（在面板里查看）</option>
                      <option value="rewrite">改写全文（对比后采用）</option>
                    </select>
                  </label>
                )}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!entry.builtin && (
              <button
                type="button"
                onClick={() => onRemove(entry)}
                disabled={running}
                className="rounded-full p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                aria-label={`删除 ${entry.skill.displayName}`}
                title="删除"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onRun(entry)}
              disabled={runningId !== null}
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {running ? '运行中' : '运行'}
            </button>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="skill-center-title">
      <div data-ui-surface className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/70 bg-slate-50 shadow-[0_34px_90px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-6 py-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900 text-white"><Puzzle className="h-5 w-5" /></div>
            <div>
              <h2 id="skill-center-title" className="text-lg font-semibold text-slate-900">Skill 中心</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500">用你的个人 API 处理当前文章。改写类结果会先给你对比，确认后才替换正文。</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">内置</h3>
            <ul className="space-y-2.5">{builtin.map(renderSkill)}</ul>
          </section>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">已导入</h3>
            {imported.length > 0
              ? <ul className="space-y-2.5">{imported.map(renderSkill)}</ul>
              : <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-400">还没有导入 Skill</p>}
          </section>
        </div>

        <div className="border-t border-slate-200 bg-white px-6 py-4">
          {importError && <p role="alert" className="mb-2 text-xs text-rose-600">{importError}</p>}
          <div className="flex items-center justify-between gap-4">
            <p className="text-[11px] leading-5 text-slate-400">
              支持 SKILL.md，或打包好的 .zip / .skill。桌面版只使用 Skill 的文字说明和参考资料，需要运行脚本、读写文件的步骤会被跳过。
            </p>
            <input ref={fileInput} type="file" accept=".md,.markdown,.txt,.zip,.skill" className="hidden" onChange={(event) => void handleFile(event.target.files?.[0])} />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={importing}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 disabled:opacity-50"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
              导入 Skill
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
