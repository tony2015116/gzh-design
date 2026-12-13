import { useEffect, useState } from 'react';
import { Check, FolderOpen, Loader2, RefreshCw } from 'lucide-react';
import { defaultSkillDirs, findLocalSkills, pickSkillDir, type LocalSkill } from '../../skills/localSkill';

interface LocalSkillImportProps {
  /** 已经有的 Skill 名字（标「会更新」） */
  existingNames: Set<string>;
  importing: boolean;
  selected: LocalSkill[];
  onSelect: (items: LocalSkill[]) => void;
}

/**
 * Skill 中心里的「从本机导入」：打开就扫描常见的 Skill 文件夹
 * （Magpie 资源库 ~/.config/magpie/library/skills；~/.agents/skills —— `npx skills add` 装在这里；还有 ~/.claude/skills、~/.codex/skills），
 * 也可以再选别的文件夹。列出来勾选导入。
 */
/** 认得出的文件夹给个名字 */
function dirLabel(dir: string): string {
  const path = dir.replace(/\\/g, '/').toLowerCase();
  if (path.endsWith('/magpie/library/skills')) return 'Magpie 资源库';
  if (path.endsWith('/.claude/skills')) return 'Claude Code';
  if (path.endsWith('/.codex/skills')) return 'Codex';
  if (path.endsWith('/.agents/skills')) return '通用';
  return '';
}

export function LocalSkillImport({ existingNames, importing, selected, onSelect }: LocalSkillImportProps) {
  const [dirs, setDirs] = useState<string[] | null>(null);
  const [found, setFound] = useState<LocalSkill[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const picked = new Set(selected.map((item) => item.dir));

  const scan = async (list: string[]) => {
    setScanning(true);
    setError('');
    try {
      setFound(list.length ? await findLocalSkills(list) : []);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '读取失败。');
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    let alive = true;
    void defaultSkillDirs()
      .then((list) => { if (alive) { setDirs(list); void scan(list); } })
      .catch((problem) => { if (alive) { setDirs([]); setError(problem instanceof Error ? problem.message : String(problem)); } });
    return () => { alive = false; };
  }, []);

  const addFolder = async () => {
    try {
      const dir = await pickSkillDir();
      if (!dir) return;
      const next = [...new Set([...(dirs ?? []), dir])];
      setDirs(next);
      onSelect([]);
      await scan(next);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  };

  const toggle = (item: LocalSkill) => onSelect(picked.has(item.dir) ? selected.filter((other) => other.dir !== item.dir) : [...selected, item]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-medium text-slate-700">扫描的文件夹</p>
        <ul className="mt-1.5 space-y-1">
          {(dirs ?? []).map((dir) => (
            <li key={dir} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1" title={dir}>
              {dirLabel(dir) && <span className="shrink-0 rounded bg-emerald-50 px-1.5 text-[11px] font-medium text-emerald-700">{dirLabel(dir)}</span>}
              <span className="min-w-0 truncate font-mono text-[11px] text-slate-600">{dir}</span>
            </li>
          ))}
          {dirs && !dirs.length && <li className="text-[12px] text-slate-500">没找到常见的 Skill 文件夹（Magpie 资源库、~/.agents/skills、~/.claude/skills、~/.codex/skills）。</li>}
        </ul>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => void addFolder()} disabled={importing || scanning} className="inline-flex h-[30px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <FolderOpen className="h-3.5 w-3.5" />选择其他文件夹…
          </button>
          <button type="button" onClick={() => void scan(dirs ?? [])} disabled={importing || scanning || !dirs?.length} className="inline-flex h-[30px] items-center gap-1.5 rounded-xl px-3 text-xs text-slate-600 hover:bg-slate-100 disabled:opacity-50">
            {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}重新扫描
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-slate-400">
          Magpie 资源库里的 Skill 会一起列出来（它放进各个 Agent 文件夹的链接也能认出，同一个只列一次）；<code>npx skills add</code> 装的在 ~/.agents/skills。导入时整个文件夹（含脚本、模板）都会存一份，Agent 运行 Skill 时都能用。
        </p>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-600">{error}</p>}

      {found && (
        <div>
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span>{found.length ? `找到 ${found.length} 个 Skill，勾选要导入的` : '这些文件夹里没有找到 Skill（带 SKILL.md 的文件夹）。'}</span>
            {found.length > 1 && (
              <button type="button" onClick={() => onSelect(selected.length === found.length ? [] : found)} className="h-6 rounded px-1 text-emerald-700 hover:underline" disabled={importing}>
                {selected.length === found.length ? '全不选' : '全选'}
              </button>
            )}
          </div>
          <ul className="space-y-2">
            {found.map((item) => {
              const on = picked.has(item.dir);
              return (
                <li key={item.dir}>
                  <button
                    type="button"
                    onClick={() => toggle(item)}
                    disabled={importing}
                    aria-pressed={on}
                    className={`flex w-full items-start gap-3 rounded-2xl border bg-white p-3.5 text-left transition-colors ${on ? 'border-emerald-500 ring-2 ring-emerald-500/15' : 'border-slate-200 hover:border-slate-300'}`}
                  >
                    <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300'}`}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-slate-900">{item.skill.displayName}</span>
                        {existingNames.has(item.skill.name) && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700">已有，导入会更新</span>}
                        {item.hasScripts && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600" title="这个 Skill 带了脚本或程序：Agent 可以运行它们（Agent 输入框下的「脚本」开关打开时）">含脚本，Agent 可运行</span>}
                      </span>
                      <span className="mt-1 line-clamp-2 block text-xs leading-5 text-slate-500">{item.skill.description || '没有简介'}</span>
                      <span className="mt-1 block truncate text-[11px] text-slate-400" title={item.dir}>
                        {item.dir}{item.references.length > 0 ? ` · 含 ${item.references.length} 份参考资料` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
