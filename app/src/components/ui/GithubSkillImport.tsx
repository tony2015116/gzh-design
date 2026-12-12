import { useState } from 'react';
import { Check, Loader2, Search } from 'lucide-react';
import { findGithubSkills, type GithubSkill } from '../../skills/githubSkill';

interface GithubSkillImportProps {
  /** 已经有的 Skill 名字（标「会更新」） */
  existingNames: Set<string>;
  importing: boolean;
  selected: GithubSkill[];
  onSelect: (items: GithubSkill[]) => void;
}

const keyOf = (item: GithubSkill) => `${item.owner}/${item.repo}@${item.ref}:${item.dir}`;

/** Skill 中心里的「从 GitHub 导入」：填链接 → 列出找到的 Skill → 勾选 */
export function GithubSkillImport({ existingNames, importing, selected, onSelect }: GithubSkillImportProps) {
  const [input, setInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<GithubSkill[] | null>(null);
  const picked = new Set(selected.map(keyOf));

  const search = async () => {
    if (!input.trim() || searching) return;
    setSearching(true);
    setError('');
    setFound(null);
    onSelect([]);
    try {
      const items = await findGithubSkills(input);
      setFound(items);
      if (items.length === 1) onSelect(items);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '读取失败，请稍后再试。');
    } finally {
      setSearching(false);
    }
  };

  const toggle = (item: GithubSkill) => {
    onSelect(picked.has(keyOf(item)) ? selected.filter((other) => keyOf(other) !== keyOf(item)) : [...selected, item]);
  };

  const field = 'h-[30px] min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-0 text-[13px] text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/25';

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="github-skill-url" className="text-xs font-medium text-slate-700">GitHub 地址</label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="github-skill-url"
            autoFocus
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void search(); }}
            placeholder="owner/repo，或仓库、文件夹、SKILL.md 的链接"
            className={field}
            disabled={importing}
          />
          <button type="button" onClick={() => void search()} disabled={!input.trim() || searching || importing} className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-700 disabled:bg-slate-300">
            {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}查找
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-slate-400">
          只支持公开仓库。整个仓库里有多个 Skill 时会都列出来，勾选要的就行，SKILL.md 同目录下的 .md / .txt 资料会一起导入。
        </p>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-600">{error}</p>}

      {found && (
        <div>
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span>找到 {found.length} 个 Skill{found.length > 1 ? '，勾选要导入的' : ''}</span>
            {found.length > 1 && (
              <button type="button" onClick={() => onSelect(selected.length === found.length ? [] : found)} className="text-emerald-700 hover:underline" disabled={importing}>
                {selected.length === found.length ? '全不选' : '全选'}
              </button>
            )}
          </div>
          <ul className="space-y-2">
            {found.map((item) => {
              const on = picked.has(keyOf(item));
              return (
                <li key={keyOf(item)}>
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
                      </span>
                      <span className="mt-1 line-clamp-2 block text-xs leading-5 text-slate-500">{item.skill.description || '没有简介'}</span>
                      <span className="mt-1 block truncate text-[11px] text-slate-400">
                        {item.owner}/{item.repo}{item.dir ? `/${item.dir}` : ''}
                        {item.files.length > 0 ? ` · 含 ${item.files.length} 份参考资料` : ''}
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
