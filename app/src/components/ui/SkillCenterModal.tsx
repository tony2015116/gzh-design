import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, FilePlus2, FileUp, FolderOpen, Github, Loader2, Pencil, Play, Puzzle, RefreshCw, Trash2, X } from 'lucide-react';
import { GithubSkillImport } from './GithubSkillImport';
import { LocalSkillImport } from './LocalSkillImport';
import { folderName, getLocalSkillBridge, isLocalOrigin, LOCAL_ORIGIN, type LocalSkill } from '../../skills/localSkill';
import type { GithubSkill } from '../../skills/githubSkill';
import type { SkillDraft, SkillEntry } from '../../skills/registry';
import type { SkillOutputMode } from '../../skills/skillFormat';

interface SkillCenterModalProps {
  skills: SkillEntry[];
  runningId: string | null;
  /** 打开时直接进入新建表单 */
  startWithCreate?: boolean;
  onRun: (entry: SkillEntry) => void;
  onImport: (file: File) => Promise<void>;
  /** 从 GitHub 导入勾选的 Skill，返回导入了几个 */
  onImportGithub: (items: GithubSkill[]) => Promise<number>;
  /** 从本机文件夹导入勾选的 Skill，返回导入了几个 */
  onImportLocal: (items: LocalSkill[]) => Promise<number>;
  /** 按记下的来源（GitHub 或本机文件夹）重新拉取 */
  onUpdateGithub: (entry: SkillEntry) => Promise<void>;
  onSave: (draft: SkillDraft, id?: string) => SkillEntry;
  onExport: (entry: SkillEntry) => void;
  onRemove: (entry: SkillEntry) => void;
  onSetOutput: (entry: SkillEntry, output: SkillOutputMode) => void;
  onClose: () => void;
}

const TYPES: Array<{ id: SkillOutputMode; name: string; hint: string }> = [
  { id: 'rewrite', name: '改写全文', hint: 'AI 改完整篇文章，先给你看改动对比，确认后才替换正文。适合润色、改风格、精简。' },
  { id: 'panel', name: '生成内容', hint: 'AI 根据文章生成新内容，在面板里查看，可以复制或插到正文开头 / 末尾。适合标题、摘要、金句、转发语。' },
];

const EMPTY_DRAFT: SkillDraft = { displayName: '', description: '', output: 'panel', instructions: '' };

const PLACEHOLDER = `写清楚要 AI 做什么、输出什么。例如：

根据文章内容，写 5 个公众号标题：
- 每个不超过 24 个字
- 不用感叹号，不用“震惊”“必看”这类词
- 至少一个用数字，至少一个用提问
最后推荐一个，说明理由。`;

export function SkillCenterModal({ skills, runningId, startWithCreate, onRun, onImport, onImportGithub, onImportLocal, onUpdateGithub, onSave, onExport, onRemove, onSetOutput, onClose }: SkillCenterModalProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  /** null：列表；'new'：新建；'github'：从 GitHub 导入；'local'：从本机导入；其他：正在编辑的 Skill id */
  const [editing, setEditing] = useState<string | null>(startWithCreate ? 'new' : null);
  const [githubPicked, setGithubPicked] = useState<GithubSkill[]>([]);
  const [localPicked, setLocalPicked] = useState<LocalSkill[]>([]);
  const canLocal = Boolean(getLocalSkillBridge());
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SkillDraft>(EMPTY_DRAFT);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (editing) setEditing(null);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, onClose]);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setMessage(null);
    try {
      await onImport(file);
      setMessage({ tone: 'ok', text: `已导入 ${file.name}。` });
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : '导入失败，请检查文件。' });
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const startGithub = () => {
    setGithubPicked([]);
    setEditing('github');
    setMessage(null);
  };

  const importGithub = async () => {
    if (!githubPicked.length) return;
    setImporting(true);
    setMessage(null);
    try {
      const count = await onImportGithub(githubPicked);
      setMessage({ tone: 'ok', text: `已从 GitHub 导入 ${count} 个 Skill。` });
      setEditing(null);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : '导入失败。' });
    } finally {
      setImporting(false);
    }
  };

  const startLocal = () => {
    setLocalPicked([]);
    setEditing('local');
    setMessage(null);
  };

  const importLocal = async () => {
    if (!localPicked.length) return;
    setImporting(true);
    setMessage(null);
    try {
      const count = await onImportLocal(localPicked);
      setMessage({ tone: 'ok', text: `已从本机导入 ${count} 个 Skill。` });
      setEditing(null);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : '导入失败。' });
    } finally {
      setImporting(false);
    }
  };

  const updateGithub = async (entry: SkillEntry) => {
    setUpdatingId(entry.id);
    setMessage(null);
    try {
      await onUpdateGithub(entry);
      setMessage({ tone: 'ok', text: `「${entry.skill.displayName}」已更新到${isLocalOrigin(entry.origin) ? '本机文件夹里' : ' GitHub 上'}的最新版本。` });
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : '更新失败。' });
    } finally {
      setUpdatingId(null);
    }
  };

  const startCreate = () => {
    setDraft(EMPTY_DRAFT);
    setEditing('new');
    setMessage(null);
  };

  const startEdit = (entry: SkillEntry) => {
    // 简介留空时文件里会填成名称，编辑时不当成用户写的简介
    const description = entry.skill.description === entry.skill.displayName ? '' : entry.skill.description;
    setDraft({ displayName: entry.skill.displayName, description, output: entry.output, instructions: entry.skill.body });
    setEditing(entry.id);
    setMessage(null);
  };

  const save = () => {
    try {
      const saved = onSave(draft, editing === 'new' ? undefined : editing ?? undefined);
      setMessage({ tone: 'ok', text: `「${saved.skill.displayName}」已保存，在「AI 助手」菜单里可以直接运行。` });
      setEditing(null);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : '保存失败。' });
    }
  };

  const renderSkill = (entry: SkillEntry) => {
    const running = runningId === entry.id;
    const removing = confirmRemove === entry.id;
    return (
      <li key={entry.id} className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-semibold text-slate-900">{entry.skill.displayName}</span>
              <label className="flex items-center" title="Skill 类型">
                <span className="sr-only">{entry.skill.displayName} 的类型</span>
                <select
                  value={entry.output}
                  onChange={(event) => onSetOutput(entry, event.target.value as SkillOutputMode)}
                  className={`cursor-pointer rounded-full border-0 py-0.5 pl-2 pr-1 text-[11px] font-medium outline-none ${entry.output === 'rewrite' ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}
                >
                  {TYPES.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </label>
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-slate-500" title={entry.skill.description}>{entry.skill.description || '没有简介'}</p>
            <p className="mt-1.5 text-[11px] text-slate-400">
              {entry.custom ? '手动创建' : isLocalOrigin(entry.origin) ? <span title={entry.origin?.slice(LOCAL_ORIGIN.length)}>来自本机 {folderName(entry.origin!.slice(LOCAL_ORIGIN.length))}</span> : entry.origin ? <>来自 GitHub <a href={entry.origin} target="_blank" rel="noreferrer" className="hover:text-emerald-700 hover:underline">{entry.fileName}</a></> : `导入自 ${entry.fileName}`}
              {entry.references.length > 0 ? ` · 含 ${entry.references.length} 份参考资料` : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {removing ? (
              <>
                <button type="button" onClick={() => { setConfirmRemove(null); onRemove(entry); }} className="rounded-full bg-rose-500 px-3 h-[30px] py-0 text-xs font-medium text-white hover:bg-rose-600">确认删除</button>
                <button type="button" onClick={() => setConfirmRemove(null)} className="rounded-full px-2.5 py-1.5 text-xs text-slate-500 hover:bg-slate-100">取消</button>
              </>
            ) : (
              <>
                {entry.origin && (
                  <button type="button" onClick={() => void updateGithub(entry)} disabled={running || updatingId !== null} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40" aria-label={`${isLocalOrigin(entry.origin) ? '从本机文件夹' : '从 GitHub'}更新 ${entry.skill.displayName}`} title={isLocalOrigin(entry.origin) ? '从本机文件夹重新读取' : '从 GitHub 更新'}>
                    <RefreshCw className={`h-4 w-4 ${updatingId === entry.id ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button type="button" onClick={() => startEdit(entry)} disabled={running} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40" aria-label={`编辑 ${entry.skill.displayName}`} title="编辑"><Pencil className="h-4 w-4" /></button>
                <button type="button" onClick={() => onExport(entry)} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`导出 ${entry.skill.displayName}`} title="导出为 SKILL.md"><Download className="h-4 w-4" /></button>
                <button type="button" onClick={() => setConfirmRemove(entry.id)} disabled={running} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40" aria-label={`删除 ${entry.skill.displayName}`} title="删除"><Trash2 className="h-4 w-4" /></button>
                <button
                  type="button"
                  onClick={() => onRun(entry)}
                  disabled={runningId !== null}
                  className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  {running ? '运行中' : '运行'}
                </button>
              </>
            )}
          </div>
        </div>
      </li>
    );
  };

  const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-[13px] text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/25';

  const form = (
    <div className="space-y-4">
      <button type="button" onClick={() => setEditing(null)} className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"><ArrowLeft className="h-3.5 w-3.5" />返回列表</button>
      <div className="grid grid-cols-[1fr_1.4fr] gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">名称</span>
          <input autoFocus value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })} placeholder="比如：写 5 个标题" className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">简介 <span className="font-normal text-slate-400">（显示在菜单里，可不填）</span></span>
          <input value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="一句话说明它做什么" className={field} />
        </label>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-slate-600">类型</legend>
        <div className="grid grid-cols-2 gap-2.5">
          {TYPES.map((type) => (
            <label key={type.id} className={`cursor-pointer rounded-xl border p-3 transition-colors ${draft.output === type.id ? 'border-emerald-500 bg-emerald-50/60' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
              <span className="flex items-center gap-2 text-[13px] font-semibold text-slate-800">
                <input type="radio" name="skill-type" checked={draft.output === type.id} onChange={() => setDraft({ ...draft, output: type.id })} className="accent-emerald-600" />
                {type.name}
              </span>
              <span className="mt-1 block text-[11px] leading-5 text-slate-500">{type.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
          指令
          <span className="font-normal text-slate-400">当前文章会自动附上；文风里的偏好也会一起带上</span>
        </span>
        <textarea value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} rows={11} placeholder={PLACEHOLDER} className={`${field} resize-y font-mono text-[13px] leading-6`} />
      </label>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="skill-center-title">
      <div data-ui-surface className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/70 bg-slate-50 shadow-[0_34px_90px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-6 py-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900 text-white"><Puzzle className="h-5 w-5" /></div>
            <div>
              <h2 id="skill-center-title" className="text-[15px] font-semibold text-slate-900">{editing === 'new' ? '新建 Skill' : editing === 'github' ? '从 GitHub 导入' : editing === 'local' ? '从本机导入' : editing ? '编辑 Skill' : 'Skill 中心'}</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500">用你的个人 API 处理当前文章。自己写指令新建，或导入别人做好的 SKILL.md。</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {editing === 'github' ? (
            <>
              <button type="button" onClick={() => setEditing(null)} className="mb-4 flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"><ArrowLeft className="h-3.5 w-3.5" />返回列表</button>
              <GithubSkillImport existingNames={new Set(skills.filter((entry) => !entry.custom).map((entry) => entry.skill.name))} importing={importing} selected={githubPicked} onSelect={setGithubPicked} />
            </>
          ) : editing === 'local' ? (
            <>
              <button type="button" onClick={() => setEditing(null)} className="mb-4 flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"><ArrowLeft className="h-3.5 w-3.5" />返回列表</button>
              <LocalSkillImport existingNames={new Set(skills.filter((entry) => !entry.custom).map((entry) => entry.skill.name))} importing={importing} selected={localPicked} onSelect={setLocalPicked} />
            </>
          ) : editing ? form : skills.length > 0 ? (
            <ul className="space-y-2.5">{skills.map(renderSkill)}</ul>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 px-6 py-8 text-center">
              <p className="text-[13px] text-slate-600">还没有 Skill</p>
              <p className="mt-1 text-xs leading-5 text-slate-400">把你常让 AI 做的事写成 Skill，比如写标题、写摘要、按你的口吻润色，以后一点就能用。</p>
              <button type="button" onClick={startCreate} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 h-[30px] py-0 text-xs font-medium text-white hover:bg-emerald-700"><FilePlus2 className="h-3.5 w-3.5" />新建第一个 Skill</button>
            </div>
          )}
          <p className="mt-4 text-[11px] leading-5 text-slate-400">AI 一键排版和智能配图是软件自带的功能，在命令面板（Ctrl/⌘ K）里搜索就能用，不需要在这里添加。</p>
        </div>

        <div className="border-t border-slate-200 bg-white px-6 py-4">
          {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mb-2 text-xs ${message.tone === 'error' ? 'text-rose-600' : 'text-emerald-600'}`}>{message.text}</p>}
          {editing === 'github' ? (
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-full px-4 h-[30px] py-0 text-xs text-slate-600 hover:bg-slate-100">取消</button>
              <button type="button" onClick={() => void importGithub()} disabled={!githubPicked.length || importing} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-5 h-[30px] py-0 text-xs font-medium text-white hover:bg-emerald-700 disabled:bg-slate-300">
                {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}导入{githubPicked.length > 1 ? ` ${githubPicked.length} 个` : ''}
              </button>
            </div>
          ) : editing === 'local' ? (
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-full px-4 h-[30px] py-0 text-xs text-slate-600 hover:bg-slate-100">取消</button>
              <button type="button" onClick={() => void importLocal()} disabled={!localPicked.length || importing} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-5 h-[30px] py-0 text-xs font-medium text-white hover:bg-emerald-700 disabled:bg-slate-300">
                {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}导入{localPicked.length > 1 ? ` ${localPicked.length} 个` : ''}
              </button>
            </div>
          ) : editing ? (
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="rounded-full px-4 h-[30px] py-0 text-xs text-slate-600 hover:bg-slate-100">取消</button>
              <button type="button" onClick={save} className="rounded-full bg-emerald-600 px-5 h-[30px] py-0 text-xs font-medium text-white hover:bg-emerald-700">保存</button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-4">
              <p className="text-[11px] leading-5 text-slate-400">支持 SKILL.md、.zip / .skill、本机文件夹和 GitHub 仓库。只用文字说明和参考资料，脚本步骤会跳过。</p>
              <input ref={fileInput} type="file" accept=".md,.markdown,.txt,.zip,.skill" className="hidden" onChange={(event) => void handleFile(event.target.files?.[0])} />
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => fileInput.current?.click()} disabled={importing} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 h-[30px] py-0 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50">
                  {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}导入
                </button>
                {canLocal && (
                  <button type="button" onClick={startLocal} disabled={importing} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 h-[30px] py-0 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50" title="从 ~/.agents/skills（Magpie、npx skills 装的）等本机文件夹导入">
                    <FolderOpen className="h-3.5 w-3.5" />从本机
                  </button>
                )}
                <button type="button" onClick={startGithub} disabled={importing} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 h-[30px] py-0 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50">
                  <Github className="h-3.5 w-3.5" />从 GitHub
                </button>
                <button type="button" onClick={startCreate} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 h-[30px] py-0 text-xs font-medium text-white hover:bg-emerald-700">
                  <FilePlus2 className="h-3.5 w-3.5" />新建 Skill
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
