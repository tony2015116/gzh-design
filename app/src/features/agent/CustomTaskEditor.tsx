import { createElement, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, Plus, Search, Trash2 } from 'lucide-react';
import { TASK_COLORS, newTaskId, validateCustomTask, type CustomTask, type TaskColor } from './customTasks';
import { TASK_ICON_GROUPS, taskIcon } from './taskIcons';

interface SkillOption { id: string; displayName: string; description?: string }

/** 按名字画任务图标（自定义任务的图标是存下来的名字） */
export function TaskGlyph({ name, size = 15, className, style }: { name: string; size?: number; className?: string; style?: CSSProperties }) {
  return createElement(taskIcon(name), { size, className, style });
}

const colorValue = (id: TaskColor) => TASK_COLORS.find((color) => color.id === id)?.value ?? TASK_COLORS[0].value;

/** 选图标和颜色：分组、可搜索 */
function IconPalette({ icon, color, onIcon, onColor }: { icon: string; color: TaskColor; onIcon: (id: string) => void; onColor: (id: TaskColor) => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const groups = TASK_ICON_GROUPS
    .map((group) => ({ ...group, icons: q ? group.icons.filter((item) => `${item.id} ${item.words}`.toLowerCase().includes(q)) : group.icons }))
    .filter((group) => group.icons.length);
  return (
    <div className="ag-ct-palette" style={{ '--ct-color': colorValue(color) } as CSSProperties}>
      <label className="ag-ct-search">
        <Search size={12} aria-hidden="true" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索图标：火、咖啡、目标…" aria-label="搜索图标" autoFocus />
      </label>
      {groups.length ? groups.map((group) => (
        <div key={group.name} role="radiogroup" aria-label={group.name}>
          <p className="ag-ct-group">{group.name}</p>
          <div className="ag-ct-icons">
            {group.icons.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={icon === item.id}
                aria-label={item.words.split(' ')[0]}
                title={item.words.split(' ').slice(0, 3).join('、')}
                className={icon === item.id ? 'is-on' : ''}
                onClick={() => onIcon(item.id)}
              >
                <item.icon size={16} />
              </button>
            ))}
          </div>
        </div>
      )) : <p className="ag-ct-empty">没有找到，换个词试试</p>}
      <div className="ag-ct-colors" role="radiogroup" aria-label="颜色">
        <span>颜色</span>
        {TASK_COLORS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={color === item.id}
            aria-label={item.label}
            title={item.label}
            className={color === item.id ? 'is-on' : ''}
            style={{ '--c': item.value } as CSSProperties}
            onClick={() => onColor(item.id)}
          />
        ))}
      </div>
    </div>
  );
}

/** 新建 / 修改自定义写作任务（在任务格子下面展开） */
export function CustomTaskEditor({ initial, skills, onSave, onCancel, onDelete }: {
  initial?: CustomTask;
  skills: SkillOption[];
  onSave: (task: CustomTask) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [task, setTask] = useState<CustomTask>(() => initial ?? {
    id: newTaskId(), label: '', hint: '', icon: 'Sparkles', color: 'green', mode: 'prompt', prompt: '', replyOnly: false,
  });
  const [palette, setPalette] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const rootRef = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<CustomTask>) => { setTask((value) => ({ ...value, ...patch })); setError(''); };
  const skillMissing = task.mode === 'skill' && task.skillId && !skills.some((skill) => skill.id === task.skillId);

  useEffect(() => { rootRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, []);

  return (
    <form
      ref={rootRef}
      className="ag-ct-form"
      aria-label={initial ? `修改「${initial.label}」` : '新建写作任务'}
      onSubmit={(event) => {
        event.preventDefault();
        const problem = validateCustomTask(task);
        if (problem) { setError(problem); return; }
        onSave(task);
      }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); if (palette) setPalette(false); else onCancel(); } }}
    >
      <h4>{initial ? <TaskGlyph name={task.icon} style={{ color: colorValue(task.color) }} /> : <Plus size={15} />}{initial ? `修改「${initial.label}」` : '新建写作任务'}</h4>

      <div className="ag-ct-row">
        <label className="ag-ct-field ag-ct-grow">
          <span>名称</span>
          <input value={task.label} maxLength={20} onChange={(event) => set({ label: event.target.value })} placeholder="比如：小红书风" autoFocus={!initial} />
        </label>
        <div className="ag-ct-field">
          <span>图标</span>
          <button
            type="button"
            className="ag-ct-iconbtn"
            style={{ '--ct-color': colorValue(task.color) } as CSSProperties}
            aria-expanded={palette}
            aria-label="选图标和颜色"
            onClick={() => setPalette((value) => !value)}
          >
            <TaskGlyph name={task.icon} size={16} /><ChevronDown size={12} className="ag-ct-chev" />
          </button>
        </div>
      </div>
      {palette && <IconPalette icon={task.icon} color={task.color} onIcon={(icon) => set({ icon })} onColor={(color) => set({ color })} />}

      <label className="ag-ct-field">
        <span>一句话说明（显示在卡片上，可不填）</span>
        <input value={task.hint} maxLength={40} onChange={(event) => set({ hint: event.target.value })} placeholder="比如：改成种草笔记的口吻" />
      </label>

      <div className="ag-ct-field">
        <span>怎么做</span>
        <div className="ag-ct-seg" role="radiogroup" aria-label="怎么做">
          <button type="button" role="radio" aria-checked={task.mode === 'prompt'} className={task.mode === 'prompt' ? 'is-on' : ''} onClick={() => set({ mode: 'prompt' })}>写提示词</button>
          <button type="button" role="radio" aria-checked={task.mode === 'skill'} className={task.mode === 'skill' ? 'is-on' : ''} onClick={() => set({ mode: 'skill' })} disabled={!skills.length} title={skills.length ? undefined : '还没有 Skill，可以先在「Skill 中心」新建或导入'}>用我的 Skill</button>
        </div>
      </div>

      {task.mode === 'skill' && (
        <label className="ag-ct-field">
          <span>用哪个 Skill</span>
          <select value={skillMissing ? '' : task.skillId ?? ''} onChange={(event) => set({ skillId: event.target.value || undefined })}>
            <option value="">选一个…</option>
            {skills.map((skill) => <option key={skill.id} value={skill.id}>{skill.displayName}</option>)}
          </select>
          {skillMissing && <small className="ag-ct-warn">原来选的 Skill 被删掉了，换一个吧</small>}
        </label>
      )}

      <label className="ag-ct-field">
        <span>{task.mode === 'skill' ? '补充要求（可选）' : '提示词'}</span>
        <textarea
          value={task.prompt}
          maxLength={4000}
          onChange={(event) => set({ prompt: event.target.value })}
          placeholder={task.mode === 'skill' ? '比如：保留口语化的表达' : '告诉它这个任务要怎么做，比如：把全文改成小红书种草笔记的口吻，段落短、多用短句，结尾加 3–5 个话题标签。事实和数字不改。'}
        />
      </label>

      <div className="ag-ct-field">
        <span>结果</span>
        <div className="ag-ct-radio" role="radiogroup" aria-label="结果">
          <label>
            <input type="radio" name={`reply-${task.id}`} checked={!task.replyOnly} onChange={() => set({ replyOnly: false })} />
            <span>改文章<small>在编辑器里逐处审阅「采用 / 撤回」</small></span>
          </label>
          <label>
            <input type="radio" name={`reply-${task.id}`} checked={task.replyOnly} onChange={() => set({ replyOnly: true })} />
            <span>只在回复里给结果<small>比如出标题、写摘要、给建议，不动文章</small></span>
          </label>
        </div>
      </div>

      {error && <p className="ag-ct-error" role="alert">{error}</p>}

      <div className="ag-ct-actions">
        {onDelete && (confirmDelete ? (
          <span className="ag-ct-confirm">
            删除这个任务？
            <button type="button" className="ag-ct-danger" onClick={onDelete}>删除</button>
            <button type="button" className="ag-ct-link" onClick={() => setConfirmDelete(false)}>不删</button>
          </span>
        ) : (
          <button type="button" className="ag-ct-link ag-ct-del" onClick={() => setConfirmDelete(true)}><Trash2 size={12} />删除</button>
        ))}
        <span className="ag-ct-spacer" />
        <button type="button" className="ag-ct-btn" onClick={onCancel}>取消</button>
        <button type="submit" className="ag-ct-btn is-primary">保存</button>
      </div>
    </form>
  );
}
