import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { ArrowUp, BookUser, Bot, ChevronDown, ChevronRight, Check, Copy, FileText, Globe, Pencil, RefreshCw, RotateCcw, Search, Undo2, Square, SquareTerminal, Wand2, Wrench, X, TerminalSquare, Plus, Star, Trash2, PenLine, Eraser, Scissors, Heading, AlignLeft, ShieldCheck, Workflow, Sparkles, Settings2, ImagePlus } from 'lucide-react';

import { getAgentBridge, type AgentInfo, type AgentKind, type AgentModelList, type AgentRawEvent } from './agentBridge';
import { diagnose, interpret, type Beat, type Diagnosis, type ToolAct } from './agentEvents';
import { newAgentImages, rehostAgentImages } from './agentImages';
import { findImageRequests, fulfillImageRequests } from './agentImageGen';
import { buildExtras, buildGuide, skillsPrompt, withContext, type AgentSkill, type SkillSource } from './agentGuide';
import { AgentMarkdown } from './AgentMarkdown';
import { CustomTaskEditor, TaskGlyph } from './CustomTaskEditor';
import { TASK_COLORS, customTaskPrompt, loadCustomTasks, removeCustomTask, saveCustomTask } from './customTasks';
import { PANEL_MAX, PANEL_MIN, usePanelWidth } from './usePanelWidth';
import { groupTimeline } from './agentTimeline';
import { boundSkill, loadTaskNotes, loadTaskPrompts, loadTaskSkills, setTaskNote, setTaskPrompt, setTaskSkill, suggestsTask, withNote, effectivePrompt } from './taskSkills';
import { addFlow, defaultFlowSkills, loadFlows, removeFlow, toggleDefaultFlow, type SkillFlow } from './skillFlows';
import './agent-panel.css';

// 以前的版本在本机存过 MCP 服务器配置（可能带着 AppSecret 之类的密钥），现在不用了，清掉
try {
  for (const key of ['gzh_agent_mcp_v1', 'gzh_agent_mcp_off_claude', 'gzh_agent_mcp_off_codex']) localStorage.removeItem(key);
} catch { /* 无痕模式等拿不到存储 */ }

/**
 * Agent 面板：在右侧和本机的 Claude Code / Codex 对话，让它直接改这篇文章。
 * 交互参考 Mars 编辑器的 Agent 面板（whyubel1eve/Mars-Editor-APP，MIT License）。
 *
 * 一轮的流程：当前正文写进这篇文章的工作目录（article.md）→ CLI 在里面读、改 →
 * 结束后读回来。编辑器里的正文在这期间没被动过，就直接替换（留快照，可在「AI 助手」里撤销）；
 * 动过的话不覆盖，等作者点「采用」。
 *
 * 外层用文章 id 做 key：换文章时面板整个重建，时间线自然清空（会话 id 按文章记着，回来还能接着聊）。
 */

const KIND_KEY = 'gzh_agent_kind';
const SESSIONS_KEY = 'gzh_agent_sessions';
const PROFILE_ON_KEY = 'gzh_agent_profile_on';

const AGENT_NAMES: Record<AgentKind, string> = { claude: 'Claude Code', codex: 'Codex' };
const INSTALL: Record<AgentKind, string> = {
  claude: 'npm install -g @anthropic-ai/claude-code',
  codex: 'npm install -g @openai/codex',
};

/** 空白页上的写作任务：点一下就发给 Agent。改文章的会在编辑器里逐处审阅；只出结果的写在回复里 */
const TASKS: Array<{ id: string; label: string; hint: string; icon: typeof Bot; prompt: string; replyOnly?: boolean }> = [
  { id: 'polish', label: '润色改写', hint: '更顺、更口语，不改原意', icon: PenLine, prompt: '通读全文，润色改写：句子更顺、更口语、更有节奏，删掉啰嗦和重复。不改变原意、观点、事实和数字，不加原文没有的信息。' },
  { id: 'deai', label: '去 AI 味', hint: '套话、排比换成具体表达', icon: Eraser, prompt: '去掉文章里的 AI 腔：空泛的总结句、对仗排比、“首先其次最后”式套路、过度修饰的形容词，换成具体、自然、像真人写的表达。事实和数字不动。' },
  { id: 'trim', label: '精简篇幅', hint: '压到七成左右', icon: Scissors, prompt: '精简全文，篇幅压到原来的七成左右：删掉重复的论述、绕弯的铺垫和不必要的例子，保留核心观点、关键事实和数字。' },
  { id: 'illustrate', label: '智能配图', hint: '挑位置放配图，萝卜来画', icon: ImagePlus, prompt: '通读全文，按段落挑出最需要配图的 2–4 个位置：讲场景、人物、情绪的段落配一张场景插画；讲数据、步骤、对比的段落配一张信息图（简洁扁平风格，图里的字尽量少）。在这些位置各插一个「萝卜代画」占位块，把画面写具体（主体、场景、光线、构图、风格），整篇图片风格保持一致。不要改动正文文字，已经有图片的段落不再加。结束时在回复里列出每张图放在哪、画的是什么。' },
  { id: 'titles', replyOnly: true, label: '优化标题', hint: '5 个候选，写在回复里', icon: Heading, prompt: '给这篇拟 5 个公众号标题，角度各不相同（悬念、数字、痛点、反常识、直给），每个说明一句为什么。写在回复里，不要改文章。' },
  { id: 'digest', replyOnly: true, label: '摘要和导语', hint: '写在回复里', icon: AlignLeft, prompt: '写一段 54 字以内的公众号摘要，再写一段吸引人读下去的开头导语（3 句以内）。写在回复里，不要改文章。' },
  { id: 'check', replyOnly: true, label: '发布前检查', hint: '错别字、病句、事实存疑', icon: ShieldCheck, prompt: '发布前检查：找出错别字、病句、标点问题、前后矛盾和事实存疑的地方（数字、日期、人名、引用），逐条列出位置和建议。写在回复里，不要改文章。' },
];

/** 「AI 一键排版」也是一个写作任务：先弹排版偏好，再交给 Agent（可以换成自己的 Skill） */
const TYPESET_TASK: (typeof TASKS)[number] = { id: 'typeset', label: 'AI 一键排版', hint: '按你的排版偏好', icon: Wand2, prompt: '' };

type Sessions = Record<string, { kind: AgentKind; id: string }>;

function loadSessions(): Sessions {
  try { return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '{}') as Sessions; } catch { return {}; }
}
function saveSessions(value: Sessions) {
  try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(value)); } catch { /* 只在本次生效 */ }
}
/** 模型和思考程度按 CLI 分开记：opus 对 codex 没意义 */
const modelKey = (kind: AgentKind) => `gzh_agent_model_${kind}`;
const effortKey = (kind: AgentKind) => `gzh_agent_effort_${kind}`;
function loadChoice(key: string): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}
function saveChoice(key: string, value: string) {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* 只在本次生效 */ }
}

interface MenuChoice { id: string; label: string; note?: string }

/** 输入框下面的小下拉（模型、思考程度），向上展开 */
function ChoiceMenu({ title, chip, inherited, value, choices, disabled, onPick }: {
  title: string;
  chip: string;
  /** 没选、跟着 CLI 配置走时，字灰一点 */
  inherited: boolean;
  value: string;
  choices: MenuChoice[];
  disabled?: boolean;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const esc = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="ag-choice" ref={rootRef}>
      <button
        type="button"
        className={`ag-choice-chip${inherited ? ' is-inherited' : ''}${open ? ' is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title}
      >
        <span>{chip}</span><ChevronDown size={11} />
      </button>
      {open && (
        <div className="ag-choice-menu" role="menu" aria-label={title}>
          {choices.map((choice) => (
            <button
              key={choice.id || 'default'}
              type="button"
              role="menuitemradio"
              aria-checked={choice.id === value}
              onClick={() => { onPick(choice.id); setOpen(false); }}
            >
              <span className="ag-choice-text">
                <strong>{choice.label}</strong>
                {choice.note && <em>{choice.note}</em>}
              </span>
              {choice.id === value && <Check size={13} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 输入框上方：选中的几个 Skill，多个时标出执行顺序 */
function ChosenSkills({ skills, onRemove }: { skills: SkillSource[]; onRemove: (id: string) => void }) {
  return (
    <div className="ag-chosen">
      <Wand2 size={12} />
      <div className="ag-chosen-list">
        {skills.map((skill, index) => (
          <span key={skill.id} className="ag-chosen-item">
            {skills.length > 1 && <b>{index + 1}</b>}{skill.displayName}
            <button type="button" onClick={() => onRemove(skill.id)} aria-label={`不用「${skill.displayName}」`}><X size={10} /></button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** 空白页：写作任务、改文流程、排版与配图，点一下就开始 */
function ToolRow({ entry }: { entry: Entry }) {
  const Icon = TOOL_ICONS[entry.act ?? 'other'];
  return (
    <div className={`ag-tool${entry.bad ? ' is-bad' : ''}`} title={entry.text}>
      <Icon size={12} className="ag-tool-icon" />
      <span className="ag-tool-verb">{entry.verb}</span>
      <span className="ag-tool-target">{entry.text}</span>
    </div>
  );
}

/**
 * 连续的工具步骤收成一行「过程 · N 步」，点开看每一步；
 * 只有一步就直接显示那一步。正在跑的那组在摘要里显示最新一步。
 */
function ToolSteps({ steps, active }: { steps: Entry[]; active: boolean }) {
  if (steps.length === 1) return <ToolRow entry={steps[0]} />;
  const last = steps[steps.length - 1];
  const bad = steps.filter((step) => step.bad).length;
  return (
    <details className={`ag-steps${active ? ' is-active' : ''}`}>
      <summary>
        <ChevronRight size={12} className="ag-steps-caret" />
        <strong>过程 · {steps.length} 步</strong>
        {bad > 0 && <em>{bad} 步出错</em>}
        <span className="ag-steps-last">{active ? `正在 ${last.verb ?? ''} ${last.text}` : summarizeSteps(steps)}</span>
      </summary>
      <div className="ag-steps-list">
        {steps.map((step) => <ToolRow key={step.id} entry={step} />)}
      </div>
    </details>
  );
}

/** 「读了 3 个文件 · 改了 1 处 · 运行 2 条命令」 */
function summarizeSteps(steps: Entry[]): string {
  const count = (act: string) => steps.filter((step) => (step.act ?? 'other') === act).length;
  const parts = [
    count('read') && `读 ${count('read')}`,
    count('search') && `找 ${count('search')}`,
    count('edit') && `改 ${count('edit')}`,
    count('run') && `运行 ${count('run')}`,
    count('web') && `查资料 ${count('web')}`,
  ].filter(Boolean);
  return parts.join(' · ');
}

function AgentHome({ kind, flows, skills, running, onTask, onFlow, onTypeset }: {
  kind: AgentKind;
  flows: SkillFlow[];
  skills: SkillSource[];
  running: boolean;
  /** 点任务：绑定了 Skill 就用那个 Skill，否则用内置提示词 */
  onTask: (prompt: string, skillId?: string) => void;
  onFlow: (flow: SkillFlow) => void;
  /** 一键排版：带上绑定的 Skill（没绑定就是萝卜排版规则） */
  onTypeset?: (skillId?: string) => void;
}) {
  const [taskSkills, setTaskSkills] = useState(loadTaskSkills);
  const [taskNotes, setTaskNotes] = useState(loadTaskNotes);
  const [taskPrompts, setTaskPrompts] = useState(loadTaskPrompts);
  /** 刚恢复默认的提示词：留着原文，旁边给一个「撤销」 */
  const [resetPrompt, setResetPrompt] = useState<{ id: string; text: string } | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [customTasks, setCustomTasks] = useState(loadCustomTasks);
  /** 正在新建（'new'）或修改哪个自定义任务 */
  const [editing, setEditing] = useState<string | null>(null);
  // 选 Skill 的小菜单：点外面或按 Esc 收起
  useEffect(() => {
    if (!picking) return;
    const close = (event: MouseEvent) => { if (!(event.target as Element).closest?.('.ag-task-wrap.is-picking')) setPicking(null); };
    const onKey = (event: { key: string }) => { if (event.key === 'Escape') setPicking(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [picking]);
  return (
    <div className="ag-home">
      <p className="ag-home-title">今天想让它做什么？</p>
      <p className="ag-home-sub">点一下就开始；改文章的会在左边编辑器里标出改动，逐处决定要不要。也可以直接在下面说。</p>

      {flows.length > 0 && (
        <section className="ag-home-sec">
          <h3>我的改文流程</h3>
          {flows.map((flow) => {
            const steps = flow.skillIds.map((id) => skills.find((skill) => skill.id === id)?.displayName).filter(Boolean);
            return (
              <button key={flow.id} type="button" className="ag-flow-card" disabled={!steps.length || running} onClick={() => onFlow(flow)} title={steps.length ? `按顺序用：${steps.join(' → ')}` : '里面的 Skill 都被删掉了'}>
                <Workflow size={15} />
                <span><strong>{flow.name}{flow.isDefault && <em>默认</em>}</strong><small>{steps.length ? steps.join(' → ') : '里面的 Skill 都被删掉了'}</small></span>
              </button>
            );
          })}
        </section>
      )}

      <section className="ag-home-sec">
        <h3>写作任务</h3>
        <div className="ag-task-grid">
          {[...(onTypeset ? [TYPESET_TASK] : []), ...TASKS].map((task) => {
            const skill = boundSkill(taskSkills, task.id, skills);
            const note = taskNotes[task.id];
            const isTypeset = task.id === TYPESET_TASK.id;
            const custom = taskPrompts[task.id];
            const edited = custom !== undefined;
            const prompt = effectivePrompt(custom, task.prompt);
            const run = () => {
              // 一键排版：先弹排版偏好，确认后带上萝卜的排版规则（和绑定的 Skill）发出去
              if (isTypeset) { onTypeset?.(skill?.id); return; }
              if (!skill) { onTask(withNote(prompt, note)); return; }
              onTask(withNote(`这次的任务是「${task.label}」。${task.replyOnly ? '结果写在回复里，不要改文章。' : ''}`, note), skill.id);
            };
            // 推荐的（名字、简介像做这件事的）排前面
            const ordered = [...skills].sort((a, b) => Number(suggestsTask(task.id, b)) - Number(suggestsTask(task.id, a)));
            const hint = skill ? `用 Skill：${skill.displayName}` : custom?.trim() ? `${task.hint} · 提示词已改` : note ? `${task.hint} · 有补充要求` : task.hint;
            return (
              <div key={task.id} className={`ag-task-wrap${picking === task.id ? ' is-picking' : ''}`}>
                <button type="button" className={`ag-task${skill || note || custom?.trim() ? ' is-skill' : ''}`} disabled={running} onClick={run} title={skill ? `用你的 Skill「${skill.displayName}」来做${note ? `；补充要求：${note}` : ''}` : note ? `${prompt || task.hint}\n补充要求：${note}` : prompt || task.hint}>
                  <task.icon size={15} />
                  <span><strong>{task.label}</strong><small>{hint}</small></span>
                </button>
                <button type="button" className="ag-task-gear" onClick={() => setPicking(picking === task.id ? null : task.id)} aria-label={`设置「${task.label}」`} aria-expanded={picking === task.id} title="换成你自己的 Skill，或加补充要求">
                  <Settings2 size={12} />
                </button>
                {picking === task.id && (
                  <div className="ag-task-pick" role="dialog" aria-label={`设置「${task.label}」`}>
                    <p>「{task.label}」用：</p>
                    <button type="button" role="menuitemradio" aria-checked={!skill} className={!skill ? 'is-on' : ''} onClick={() => setTaskSkills(setTaskSkill(task.id, null))}>
                      <strong>{isTypeset ? '萝卜排版规则' : custom?.trim() ? '我改过的提示词' : '内置提示词'}</strong><small>{task.hint}</small>
                    </button>
                    {ordered.map((item) => (
                      <button key={item.id} type="button" role="menuitemradio" aria-checked={skill?.id === item.id} className={skill?.id === item.id ? 'is-on' : ''} onClick={() => setTaskSkills(setTaskSkill(task.id, item.id))}>
                        <strong>{item.displayName}{suggestsTask(task.id, item) && <em>推荐</em>}</strong>
                        {item.description && <small>{item.description}</small>}
                      </button>
                    ))}
                    {!isTypeset && !skill && (
                      <div className="ag-task-note">
                        <span className="ag-task-note-head">
                          <label htmlFor={`ag-prompt-${task.id}`}>提示词{edited && <em>已改</em>}</label>
                          {edited && (
                            <button type="button" onClick={() => { setResetPrompt({ id: task.id, text: custom }); setTaskPrompts(setTaskPrompt(task.id, null)); }} title="改回萝卜自带的提示词">
                              <RotateCcw size={11} />恢复默认
                            </button>
                          )}
                          {!edited && resetPrompt?.id === task.id && (
                            <button type="button" onClick={() => { setTaskPrompts(setTaskPrompt(task.id, resetPrompt.text)); setResetPrompt(null); }} title="改回刚才自己写的提示词">
                              <Undo2 size={11} />撤销
                            </button>
                          )}
                        </span>
                        <textarea
                          id={`ag-prompt-${task.id}`}
                          value={custom ?? task.prompt}
                          placeholder={task.prompt}
                          rows={5}
                          maxLength={4000}
                          onChange={(event) => setTaskPrompts(setTaskPrompt(task.id, event.target.value, task.prompt))}
                        />
                      </div>
                    )}
                    {isTypeset ? (
                      <p className="ag-task-note-hint">补充要求在点开后的「AI 排版偏好」里写；换成 Skill 时，仍按萝卜支持的语法排版。</p>
                    ) : (skill || note) && (
                      <label className="ag-task-note">
                        <span>补充要求（可选，每次都会带上）</span>
                        <textarea
                          defaultValue={note ?? ''}
                          rows={2}
                          maxLength={500}
                          placeholder="比如：保留口语化的表达；标题不超过 20 字"
                          onChange={(event) => setTaskNotes(setTaskNote(task.id, event.target.value))}
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {customTasks.map((task) => {
            const skill = task.mode === 'skill' ? skills.find((item) => item.id === task.skillId) ?? null : null;
            const broken = task.mode === 'skill' && !skill;
            const color = TASK_COLORS.find((item) => item.id === task.color)?.value;
            const hint = broken ? 'Skill 被删掉了，点 ⚙ 换一个' : task.hint || (skill ? `用 Skill：${skill.displayName}` : task.replyOnly ? '写在回复里' : '改文章');
            return (
              <div key={task.id} className="ag-task-wrap is-custom">
                <button
                  type="button"
                  className="ag-task is-custom"
                  style={{ '--ct-color': color } as CSSProperties}
                  disabled={running || broken}
                  onClick={() => onTask(customTaskPrompt(task, Boolean(skill)), skill?.id)}
                  title={broken ? '用到的 Skill 被删掉了，点右上角 ⚙ 换一个' : skill ? `用你的 Skill「${skill.displayName}」来做${task.prompt.trim() ? `；补充要求：${task.prompt.trim()}` : ''}` : task.prompt}
                >
                  <TaskGlyph name={task.icon} className="ag-ct-icon" />
                  <span><strong><b>{task.label}</b><em className="ag-ct-tag">自定义</em></strong><small>{hint}</small></span>
                </button>
                <button type="button" className="ag-task-gear" onClick={() => setEditing(task.id)} aria-label={`修改「${task.label}」`} title="修改或删除">
                  <Settings2 size={12} />
                </button>
              </div>
            );
          })}
          {editing ? (
            <CustomTaskEditor
              key={editing}
              initial={customTasks.find((task) => task.id === editing)}
              skills={skills}
              onCancel={() => setEditing(null)}
              onSave={(task) => { setCustomTasks(saveCustomTask(task)); setEditing(null); }}
              onDelete={editing === 'new' ? undefined : () => { setCustomTasks(removeCustomTask(editing)); setEditing(null); }}
            />
          ) : (
            <button type="button" className="ag-task-add" onClick={() => { setPicking(null); setEditing('new'); }}>
              <Plus size={15} />新建写作任务
            </button>
          )}
        </div>
      </section>


      <p className="ag-rest-line ag-quiet">运行的是你电脑上的 {kind === 'claude' ? 'claude' : 'codex'}，用你自己的账号；只能改这篇文章的副本。下面「Skill」可以点名用哪个、多选按顺序执行；说「以后…」它会记进文风。</p>
    </div>
  );
}

function loadProfileOn(): boolean {
  try { return localStorage.getItem(PROFILE_ON_KEY) !== '0'; } catch { return true; }
}
const COMMANDS_KEY = 'gzh_agent_allow_commands';
/** 允许 Agent 运行命令（Skill 里的脚本要用），默认允许 */
function loadAllowCommands(): boolean {
  try { return localStorage.getItem(COMMANDS_KEY) !== '0'; } catch { return true; }
}
function loadKind(): AgentKind {
  try { return localStorage.getItem(KIND_KEY) === 'codex' ? 'codex' : 'claude'; } catch { return 'claude'; }
}

interface Entry extends Beat {
  id: number;
  fail?: Diagnosis;
}

interface Props {
  articleId: string;
  title: string;
  /** 最新正文（发出去时读一次，结束时再读一次判断作者有没有动过） */
  getMarkdown: () => string;
  /** 用 agent 改好的正文替换编辑器内容（会先留撤销快照） */
  /** 改好了：交给编辑器显示改前 / 改后对比，作者点「采用」才写回 */
  onReview: (before: string, after: string, done: (accepted: boolean) => void) => void;
  onClose: () => void;
  /** 「AI 助手」里的 Skill：每轮放进工作目录，也能在面板里点名用 */
  skills: SkillSource[];
  /** 当前文风（Markdown） */
  getProfile: () => string;
  /** agent 往文风里加了偏好：存回档案 */
  onProfileChange: (content: string) => void;
  /** 从「AI 助手」菜单点了 Skill：打开面板并选中它（nonce 每次点都变） */
  skillRequest?: { id: string; nonce: number } | null;
  /** 主界面要它做一件事（比如按排版偏好排版）：text 发给 Agent，label 显示在对话里 */
  promptRequest?: { text: string; label: string; nonce: number; skillIds?: string[] } | null;
  onPromptTaken?: () => void;
  /** 空白页上的「AI 一键排版」：先选排版偏好，确认后由主界面发 promptRequest 过来 */
  onTypeset?: (skillId?: string) => void;
}

const TOOL_ICONS: Record<ToolAct, typeof FileText> = {
  read: FileText,
  edit: Pencil,
  search: Search,
  web: Globe,
  run: SquareTerminal,
  other: Wrench,
};

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ag-cmd"
      title="复制命令"
      onClick={() => {
        void navigator.clipboard?.writeText(command).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      <code>{command}</code>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

export function AgentPanel({ articleId, title, getMarkdown, onReview, onClose, skills, getProfile, onProfileChange, skillRequest, promptRequest, onPromptTaken, onTypeset }: Props) {
  const bridge = getAgentBridge();
  const [infos, setInfos] = useState<AgentInfo[] | null>(null);
  const [probing, setProbing] = useState(false);
  const [kind, setKind] = useState<AgentKind>(loadKind);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [live, setLive] = useState('');
  const panelWidth = usePanelWidth();
  const [draft, setDraft] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  /** 正在把这一轮新加的网络图片转存到 PicGo */
  const [rehosting, setRehosting] = useState<{ done: number; total: number; what: string } | null>(null);
  const [profileOn, setProfileOn] = useState(loadProfileOn);
  /** 每个 CLI 的模型菜单（打开面板 / 切换时读一次） */
  const [modelLists, setModelLists] = useState<Partial<Record<AgentKind, AgentModelList>>>({});
  const [choices, setChoices] = useState(() => ({
    claude: { model: loadChoice(modelKey('claude')), effort: loadChoice(effortKey('claude')) },
    codex: { model: loadChoice(modelKey('codex')), effort: loadChoice(effortKey('codex')) },
  }));
  /** 选中的 Skill，按点选顺序执行；默认流程打开面板时自动选上 */
  const [skillIds, setSkillIds] = useState<string[]>(() => (skillRequest ? [skillRequest.id] : defaultFlowSkills(skills.map((skill) => skill.id))));
  const [flows, setFlows] = useState<SkillFlow[]>(loadFlows);
  const [naming, setNaming] = useState<string | null>(null);
  const [flowError, setFlowError] = useState('');
  const [seenNonce, setSeenNonce] = useState(skillRequest?.nonce ?? 0);
  const [skillMenu, setSkillMenu] = useState(false);
  const [allowCommands, setAllowCommands] = useState(loadAllowCommands);
  // 面板已经开着时又从菜单点了 Skill：渲染时同步选中（不在 effect 里 setState）
  if (skillRequest && skillRequest.nonce !== seenNonce) {
    setSeenNonce(skillRequest.nonce);
    setSkillIds([skillRequest.id]);
  }
  /** 这一轮发出去时放进目录的文风，结束时比对有没有被改 */
  const sentProfileRef = useRef<string | null>(null);
  const [sessions, setSessions] = useState<Sessions>(loadSessions);

  const seq = useRef(1);
  const runRef = useRef<string | null>(null);
  const sentRef = useRef('');
  // 作者在对比窗口里采用或放弃之后
  const reviewDone = (accepted: boolean) => {
    setPending(null);
    push({ role: 'note', text: accepted ? '审阅完了，留下的改动已写进正文（Ctrl+K 搜「撤销」可以整篇恢复到改之前）' : '没有采用这次改动，正文保持原样' });
  };
  const evidenceRef = useRef<string[]>([]);
  const failedRef = useRef(false);
  const liveRef = useRef('');
  /** run() 返回 runId 之前就到的事件先存着 */
  const earlyRef = useRef<AgentRawEvent[]>([]);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const finishRef = useRef<(code: string) => void>(() => undefined);

  const running = runId !== null || rehosting !== null;
  const selectedSkills = skillIds.map((id) => skills.find((skill) => skill.id === id)).filter((skill): skill is SkillSource => Boolean(skill));
  const installed = (k: AgentKind) => Boolean(infos?.find((info) => info.kind === k)?.bin);
  const session = sessions[articleId]?.kind === kind ? sessions[articleId] : undefined;
  const modelList = modelLists[kind];
  // 记下的模型不在当前菜单里了（换了 provider）就当没选：传一个 CLI 不认的名字只会在发送时报错
  const model = modelList && modelList.models.some((m) => m.id === choices[kind].model) ? choices[kind].model : '';
  const effort = modelList && modelList.efforts.includes(choices[kind].effort) ? choices[kind].effort : '';
  const pickChoice = (field: 'model' | 'effort', value: string) => {
    setChoices((all) => ({ ...all, [kind]: { ...all[kind], [field]: value } }));
    saveChoice(field === 'model' ? modelKey(kind) : effortKey(kind), value);
  };

  const push = useCallback((beat: Beat & { fail?: Diagnosis }) => {
    setEntries((list) => [...list, { ...beat, id: seq.current++ }]);
  }, []);

  const applyProbe = useCallback((list: AgentInfo[]) => {
    setInfos(list);
    // 默认选中的没装、另一个装了：自动换过去
    const has = (k: AgentKind) => Boolean(list.find((info) => info.kind === k)?.bin);
    setKind((current) => {
      const other: AgentKind = current === 'claude' ? 'codex' : 'claude';
      return !has(current) && has(other) ? other : current;
    });
  }, []);

  const probe = async () => {
    if (!bridge) return;
    setProbing(true);
    const result = await bridge.probe();
    setProbing(false);
    if (result.ok) applyProbe(result.data);
  };

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.probe().then((result) => { if (alive && result.ok) applyProbe(result.data); });
    return () => { alive = false; };
  }, [bridge, applyProbe]);
  // 切到哪个 CLI 就读它的模型菜单（codex 的列表在每台电脑上不一样，要读它自己的配置）
  useEffect(() => {
    if (!bridge || modelLists[kind]) return;
    let alive = true;
    void bridge.models(kind).then((result) => {
      if (alive && result.ok) setModelLists((all) => ({ ...all, [kind]: result.data }));
    });
    return () => { alive = false; };
  }, [bridge, kind, modelLists]);

  useEffect(() => { try { localStorage.setItem(KIND_KEY, kind); } catch { /* 忽略 */ } }, [kind]);

  // Skill 菜单：点外面或按 Esc 收起
  useEffect(() => {
    if (!skillMenu) return;
    const close = (event: MouseEvent) => {
      if (!(event.target as HTMLElement).closest?.('.ag-skill-wrap')) setSkillMenu(false);
    };
    const onKey = (event: { key: string }) => { if (event.key === 'Escape') setSkillMenu(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [skillMenu]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [entries, live, pending]);

  const sealLive = useCallback((text?: string) => {
    const final = (text ?? liveRef.current).trim();
    liveRef.current = '';
    setLive('');
    if (final) push({ role: 'agent', text: final });
  }, [push]);

  const handle = useCallback((event: AgentRawEvent) => {
    const result = interpret(event);
    if (result.delta) {
      liveRef.current += result.delta;
      setLive(liveRef.current);
    }
    if (result.live !== undefined) {
      liveRef.current = result.live;
      setLive(result.live);
    }
    if (result.seal !== undefined) sealLive(result.seal);
    if (result.beats.length) {
      if (liveRef.current) sealLive();
      result.beats.forEach(push);
    }
    if (result.sessionId) {
      setSessions((all) => {
        const next = { ...all, [articleId]: { kind: event.kind, id: result.sessionId! } };
        saveSessions(next);
        return next;
      });
    }
    if (result.evidence) evidenceRef.current.push(result.evidence);
    if (result.failed) failedRef.current = true;
    if (result.exitCode !== undefined) finishRef.current(result.exitCode);
  }, [articleId, push, sealLive]);

  // 订阅一次；只处理当前这一轮的事件
  useEffect(() => {
    if (!bridge) return;
    return bridge.onEvent((event) => {
      if (!runRef.current) { earlyRef.current.push(event); return; }
      if (event.runId === runRef.current) handle(event);
    });
  }, [bridge, handle]);

  // 每次渲染后更新「结束一轮」要做的事（要读到最新的 kind / articleId / getMarkdown）
  useEffect(() => {
  finishRef.current = (code: string) => {
    const stopped = code === 'stopped';
    if (liveRef.current) sealLive();
    runRef.current = null;
    setRunId(null);
    const kindNow = kind;
    if (!stopped && (failedRef.current || (code !== '0' && code !== ''))) {
      push({ role: 'fail', text: '', fail: diagnose(kindNow, evidenceRef.current, code) });
    }
    if (stopped) push({ role: 'note', text: '已停止' });
    if (!bridge) return;
    const sentProfile = sentProfileRef.current;
    if (sentProfile !== null && !stopped) {
      void bridge.read(articleId, 'writer-profile.md').then((result) => {
        if (result.ok && result.data.trim() && result.data !== sentProfile) {
          onProfileChange(result.data);
          push({ role: 'note', text: '已把你说的偏好记进「我的文风」' });
        }
      });
    }
    void bridge.read(articleId).then(async (result) => {
      if (!result.ok) return;
      let next = result.data;
      if (next === sentRef.current && (stopped || !findImageRequests(next).length)) {
        if (!stopped) push({ role: 'note', text: '正文没有改动' });
        return;
      }
      // 「萝卜代画」占位块：用作者设置的生图模型画出来，传到 PicGo 图床（停下来的那一轮不画）
      const asked = stopped ? 0 : findImageRequests(next).length;
      if (asked) {
        setRehosting({ done: 0, total: asked, what: '正在用你设置的生图模型画图' });
        const drawn = await fulfillImageRequests(next, { onProgress: (done, all) => setRehosting({ done, total: all, what: '正在用你设置的生图模型画图' }) });
        setRehosting(null);
        next = drawn.markdown;
        if (drawn.made) push({ role: 'note', text: `已画好 ${drawn.made} 张图，传到了 PicGo 图床` });
        if (drawn.failed) {
          push({
            role: 'fail',
            text: '',
            fail: {
              title: `${drawn.failed} 张图没画出来`,
              hint: `正文里先留着占位块，弄好后跟 Agent 说「把图画出来」就会重画。${drawn.firstError ? `\n${drawn.firstError}` : ''}`,
            },
          });
        }
      }
      // 它新放进来的网络图片、Base64 图片先转存到作者的 PicGo 图床，再写回（写回和撤销都只有一步）
      const total = newAgentImages(sentRef.current, next).length;
      if (total) {
        setRehosting({ done: 0, total, what: '正在把图片转存到 PicGo 图床' });
        const moved = await rehostAgentImages(sentRef.current, next, (done, all) => setRehosting({ done, total: all, what: '正在把图片转存到 PicGo 图床' }));
        setRehosting(null);
        next = moved.markdown;
        if (moved.uploaded) push({ role: 'note', text: `已把 ${moved.uploaded} 张图片转存到 PicGo 图床` });
        if (moved.failed) {
          push({
            role: 'fail',
            text: '',
            fail: {
              title: `${moved.failed} 张图片没转存到图床`,
              hint: `保留了原地址（网络图片可能失效或被防盗链；Base64 图片很占地方，公众号也不一定显示）。看看 PicGo 是否打开、图床设置是否正确（设置 → PicGo 图床），之后也可以在「文章图片」里一键上传。${moved.firstError ? `\n${moved.firstError}` : ''}`,
            },
          });
        }
      }
      if (next === sentRef.current) {
        push({ role: 'note', text: '正文没有改动' });
        return;
      }
      // 先给作者看改前 / 改后，点「采用」才写回（停下来的那一轮可能只改了一半，对比里会看出来）
      setPending(next);
      onReview(sentRef.current, next, reviewDone);
      push({ role: 'note', text: stopped ? '这轮中途停下了，改了一半的内容已标在编辑器里，逐处看过再决定' : '改动已标在左边编辑器里：红色是删掉的、绿色是新加的，可以逐处「采用 / 撤回」，或在上方「全部采用 / 全部放弃」' });
    });
  };
  });

  const toggleSkill = (id: string) => setSkillIds((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]));
  const applyFlow = (flow: SkillFlow) => {
    setSkillIds(flow.skillIds.filter((id) => skills.some((skill) => skill.id === id)));
    setSkillMenu(false);
    inputRef.current?.focus();
  };
  const saveFlow = () => {
    try {
      setFlows(addFlow(naming ?? '', skillIds));
      setNaming(null);
      setFlowError('');
    } catch (error) {
      setFlowError(error instanceof Error ? error.message : String(error));
    }
  };

  /** useSkillIds：空白页上点任务（不带 Skill）或流程（带这套流程的 Skill）时，不用输入框上方选中的 */
  /** shownAs：对话里显示的话（提示词很长时，比如排版规则） */
  const send = async (text?: string, useSkillIds?: string[], shownAs?: string) => {
    const said = (text ?? draft).trim();
    const chosenSkills = useSkillIds ? useSkillIds.map((id) => skills.find((skill) => skill.id === id)).filter((skill): skill is SkillSource => Boolean(skill)) : selectedSkills;
    if (!bridge || (!said && !chosenSkills.length) || running || !installed(kind)) return;
    const profile = profileOn ? getProfile() : null;
    const extras = buildExtras(skills, profile);
    const picked: AgentSkill[] = chosenSkills.map((chosen) => extras.skills.find((item) => item.id === chosen.id)).filter((item): item is AgentSkill => Boolean(item));
    const prompt = picked.length ? skillsPrompt(picked, said) : said;
    setDraft('');
    // 发完清掉；有默认流程就重新选上
    setSkillIds(defaultFlowSkills(skills.map((skill) => skill.id)));
    setPending(null);
    push({ role: 'you', text: shownAs ?? (picked.length ? `用${picked.map((item) => `「${item.displayName}」`).join(' → ')}${said ? `：${said}` : ''}` : said) });
    sentProfileRef.current = profile;
    evidenceRef.current = [];
    failedRef.current = false;
    earlyRef.current = [];
    const markdown = getMarkdown();
    sentRef.current = markdown;
    runRef.current = null;
    setRunId('starting');
    const result = await bridge.run({
      kind,
      articleId,
      markdown,
      guide: buildGuide(extras),
      prompt: withContext(prompt, title),
      resume: session?.id,
      model: model || undefined,
      effort: effort || undefined,
      files: extras.files,
      allowCommands,
      skillFolders: extras.skills.map((item) => ({ id: item.id, dir: item.dir, ...(item.sourceDir ? { source: item.sourceDir } : {}) })),
    });
    if (!result.ok) {
      setRunId(null);
      push({ role: 'fail', text: '', fail: { title: `${AGENT_NAMES[kind]} 没能启动`, hint: result.error } });
      return;
    }
    runRef.current = result.data.runId;
    setRunId(result.data.runId);
    const early = earlyRef.current.filter((event) => event.runId === result.data.runId);
    earlyRef.current = [];
    early.forEach(handle);
  };
  // 主界面发来的请求（排版偏好确认后）：等检测完装没装 Agent、上一轮也结束了再发；发出去就告诉主界面清掉
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; });
  const ready = infos !== null && !running;
  useEffect(() => {
    if (!promptRequest || !ready) return;
    onPromptTaken?.();
    void sendRef.current(promptRequest.text, promptRequest.skillIds ?? [], promptRequest.label);
  }, [promptRequest, ready, onPromptTaken]);
  /** 空白页上点流程：直接按这套流程跑 */
  const runFlow = (flow: SkillFlow) => void send('', flow.skillIds);

  const stop = () => {
    if (bridge && runRef.current) void bridge.stop(runRef.current);
  };

  const newConversation = () => {
    setSessions((all) => {
      const next = { ...all };
      delete next[articleId];
      saveSessions(next);
      return next;
    });
    setEntries([]);
    setLive('');
    setPending(null);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  /* ---------------- 渲染 ---------------- */

  const head = (
    <div className="ag-head">
      <span className="ag-title"><Sparkles size={15} />AI 写作</span>
      {bridge && (
        <div className="ag-seg" role="radiogroup" aria-label="选择 agent" style={{ ['--seg-i' as string]: kind === 'claude' ? 0 : 1 }}>
          {(['claude', 'codex'] as AgentKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={kind === k ? 'is-on' : ''}
              disabled={running}
              title={infos && !installed(k) ? `${AGENT_NAMES[k]} 没装` : AGENT_NAMES[k]}
              onClick={() => setKind(k)}
            >
              {k === 'claude' ? 'Claude' : 'Codex'}
              {infos && !installed(k) && <span className="ag-off" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="ag-icon" onClick={newConversation} disabled={running} title="新对话（忘掉这篇之前聊过的）" aria-label="新对话">
        <RotateCcw size={14} />
      </button>
      <button type="button" className="ag-icon" onClick={onClose} title="收起" aria-label="收起 Agent 面板"><X size={15} /></button>
    </div>
  );

  if (!bridge) {
    return (
      <aside className={`agent-panel${panelWidth.dragging ? ' is-resizing' : ''}`} aria-label="Agent" style={{ '--ag-width': `${panelWidth.width}px` } as CSSProperties}>
        <div
          className="ag-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整 AI 写作面板宽度"
          aria-valuemin={PANEL_MIN}
          aria-valuemax={PANEL_MAX}
          aria-valuenow={panelWidth.width}
          tabIndex={0}
          title="拖动调整宽度，双击恢复默认"
          onPointerDown={panelWidth.onPointerDown}
          onDoubleClick={panelWidth.reset}
          onKeyDown={panelWidth.onKeyDown}
        />
        {head}
        <div className="ag-rest">
          <Bot size={26} className="ag-rest-icon" />
          <p className="ag-rest-title">Agent 需要桌面版</p>
          <p className="ag-rest-line">它会在你电脑上运行已经装好、已经登录的 Claude Code 或 Codex，直接改这篇文章。网页里没法启动本机程序，请用萝卜排版桌面版。</p>
        </div>
      </aside>
    );
  }

  const nothingInstalled = infos !== null && !installed('claude') && !installed('codex');
  const currentMissing = infos !== null && !installed(kind);

  return (
    <aside className={`agent-panel${panelWidth.dragging ? ' is-resizing' : ''}`} aria-label="Agent" style={{ '--ag-width': `${panelWidth.width}px` } as CSSProperties}>
        <div
          className="ag-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整 AI 写作面板宽度"
          aria-valuemin={PANEL_MIN}
          aria-valuemax={PANEL_MAX}
          aria-valuenow={panelWidth.width}
          tabIndex={0}
          title="拖动调整宽度，双击恢复默认"
          onPointerDown={panelWidth.onPointerDown}
          onDoubleClick={panelWidth.reset}
          onKeyDown={panelWidth.onKeyDown}
        />
      {head}

      <div className="ag-log" ref={logRef} aria-live="polite">
        {entries.length === 0 && !live && (
          currentMissing ? (
            <div className="ag-rest">
              <Bot size={26} className="ag-rest-icon" />
              <p className="ag-rest-title">{nothingInstalled ? '还没装 Claude Code 或 Codex' : `没找到 ${AGENT_NAMES[kind]}`}</p>
              <p className="ag-rest-line">Agent 用的是你电脑上的命令行工具和你自己的账号，萝卜不另收费。在终端里装好、登录一次：</p>
              <CopyCommand command={INSTALL[kind]} />
              <p className="ag-rest-line">装完运行一次 <code>{kind === 'claude' ? 'claude' : 'codex login'}</code> 登录，再点：</p>
              <button type="button" className="ag-btn" onClick={() => void probe()} disabled={probing}>
                <RefreshCw size={13} className={probing ? 'ag-spin' : ''} />重新检测
              </button>
            </div>
          ) : (
            <AgentHome
              kind={kind}
              flows={flows}
              skills={skills}
              running={running}
              onTask={(prompt, skillId) => void send(prompt, skillId ? [skillId] : [])}
              onFlow={runFlow}
              onTypeset={onTypeset}
            />
          )
        )}

        {groupTimeline(entries).map((item, index, all) => {
          if (item.kind === 'steps') return <ToolSteps key={item.id} steps={item.steps} active={running && !live && index === all.length - 1} />;
          const entry = item.entry;
          if (entry.role === 'you') return <div key={entry.id} className="ag-you">{entry.text}</div>;
          if (entry.role === 'agent') return <AgentMarkdown key={entry.id} text={entry.text} />;
          if (entry.role === 'note') return <div key={entry.id} className="ag-note">{entry.text}</div>;
          if (entry.role === 'fail' && entry.fail) {
            return (
              <div key={entry.id} className="ag-fail" role="alert">
                <strong>{entry.fail.title}</strong>
                <span>{entry.fail.hint}</span>
                {entry.fail.command && <CopyCommand command={entry.fail.command} />}
              </div>
            );
          }
          return null;
        })}

        {live && <AgentMarkdown text={live} live />}
        {rehosting && <div className="ag-note">{rehosting.what}… {rehosting.done}/{rehosting.total}</div>}
        {running && !rehosting && !live && <div className="ag-working"><span /><span /><span /></div>}

      </div>

      <div className="ag-composer">
        <div className="ag-box">
          {selectedSkills.length > 0 && <ChosenSkills skills={selectedSkills} onRemove={toggleSkill} />}
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={currentMissing ? `先装好 ${AGENT_NAMES[kind]}` : selectedSkills.length ? '还有什么要补充的？（可以不写，直接发送）' : session ? '接着说…' : '想让它怎么改？'}
            disabled={currentMissing}
            rows={3}
            aria-label="给 agent 的指令"
          />
          <div className="ag-box-foot">
            <div className="ag-skill-wrap">
              <button
                type="button"
                className={`ag-chip${skillMenu ? ' is-on' : ''}`}
                onClick={() => setSkillMenu((open) => !open)}
                disabled={currentMissing}
                aria-expanded={skillMenu}
                title={skills.length ? '点名用「AI 助手」里的某个 Skill' : '还没有 Skill：在「AI 助手 → Skill 中心」里添加'}
              >
                <Wand2 size={11} />Skill<ChevronDown size={10} />
              </button>
              {skillMenu && (
                <div className="ag-skill-menu" role="menu">
                  {flows.length > 0 && (
                    <>
                      <div className="ag-menu-label">改文流程</div>
                      {flows.map((flow) => {
                        const names = flow.skillIds.map((id) => skills.find((skill) => skill.id === id)?.displayName).filter(Boolean);
                        return (
                          <div key={flow.id} className="ag-flow">
                            <button type="button" role="menuitem" className="ag-flow-use" onClick={() => applyFlow(flow)} title="选上这套流程里的 Skill">
                              <strong>{flow.name}</strong>
                              <span>{names.length ? names.join(' → ') : '里面的 Skill 都被删掉了'}</span>
                            </button>
                            <button type="button" className={`ag-flow-icon${flow.isDefault ? ' is-on' : ''}`} onClick={() => setFlows(toggleDefaultFlow(flow.id))} title={flow.isDefault ? '默认流程：每次都自动选上。点一下取消默认' : '设为默认：打开 Agent 和每次发送后都自动选上'} aria-label={flow.isDefault ? `取消默认「${flow.name}」` : `把「${flow.name}」设为默认`}>
                              <Star size={12} fill={flow.isDefault ? 'currentColor' : 'none'} />
                            </button>
                            <button type="button" className="ag-flow-icon" onClick={() => setFlows(removeFlow(flow.id))} title="删除这套流程" aria-label={`删除「${flow.name}」`}><Trash2 size={12} /></button>
                          </div>
                        );
                      })}
                      <div className="ag-menu-label">Skill（可多选，按点选顺序执行）</div>
                    </>
                  )}
                  {skills.length ? skills.map((skill) => {
                    const order = skillIds.indexOf(skill.id);
                    return (
                      <button
                        key={skill.id}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={order >= 0}
                        className={order >= 0 ? 'is-on' : ''}
                        onClick={() => toggleSkill(skill.id)}
                      >
                        <strong>{skill.displayName}</strong>
                        <span>{skill.description}</span>
                        <em className={order >= 0 ? 'is-order' : ''}>{order >= 0 ? order + 1 : '+'}</em>
                      </button>
                    );
                  }) : (
                    <div className="ag-skill-empty">还没有 Skill。在「AI 助手 → Skill 中心」里新建或导入，这里就能用；Agent 每轮也都能看到它们。</div>
                  )}
                  {skillIds.length > 0 && (
                    <div className="ag-flow-save">
                      {naming === null ? (
                        <button type="button" className="ag-flow-new" onClick={() => { setNaming(''); setFlowError(''); }}>
                          <Plus size={12} />把选中的 {skillIds.length} 个存成改文流程
                        </button>
                      ) : (
                        <form onSubmit={(event) => { event.preventDefault(); saveFlow(); }} className="ag-flow-form">
                          <input autoFocus value={naming} onChange={(event) => setNaming(event.target.value)} placeholder="流程名，比如 公众号定稿" aria-label="流程名" />
                          <button type="submit">保存</button>
                          <button type="button" onClick={() => setNaming(null)}>取消</button>
                        </form>
                      )}
                      {flowError && <p className="ag-flow-error">{flowError}</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className={`ag-chip${profileOn ? ' is-on' : ''}`}
              aria-pressed={profileOn}
              onClick={() => {
                const next = !profileOn;
                setProfileOn(next);
                try { localStorage.setItem(PROFILE_ON_KEY, next ? '1' : '0'); } catch { /* 只在本次生效 */ }
              }}
              title={profileOn ? '按你的文风来写；你说「以后…」时它会记进「我的文风」。点一下关掉' : '这几轮不参考文风'}
            >
              <BookUser size={11} />文风
            </button>
            <button
              type="button"
              className={`ag-chip${allowCommands ? ' is-on' : ''}`}
              aria-pressed={allowCommands}
              onClick={() => {
                const next = !allowCommands;
                setAllowCommands(next);
                try { localStorage.setItem(COMMANDS_KEY, next ? '1' : '0'); } catch { /* 只在本次生效 */ }
              }}
              title={allowCommands
                ? '允许它运行命令：Skill 里的脚本（比如抓文章、检查、推送）能用，只在萝卜的临时工作目录里运行。点一下关掉'
                : '不让它运行命令：Skill 只用说明和资料部分，脚本不会运行。点一下打开'}
            >
              <TerminalSquare size={11} />脚本
            </button>
            {session && <span className="ag-context" title="会接着这篇之前的对话">接着聊</span>}
            {running ? (
              <button type="button" className="ag-send is-stop" onClick={stop} disabled={runId === 'starting'} aria-label="停止"><Square size={11} fill="currentColor" /></button>
            ) : (
              <button type="button" className="ag-send" onClick={() => void send()} disabled={(!draft.trim() && !selectedSkills.length) || currentMissing} aria-label="发送（Enter）" title="发送（Enter，Shift+Enter 换行）"><ArrowUp size={14} /></button>
            )}
          </div>
        </div>
        {modelList && !currentMissing && (
          <div className="ag-choices">
            <ChoiceMenu
              title="模型"
              chip={model || modelList.current || '默认模型'}
              inherited={!model}
              value={model}
              disabled={running}
              choices={[
                { id: '', label: '默认', note: modelList.current ? `跟着 ${kind} 自己的配置：${modelList.current}` : `跟着 ${kind} 自己的配置走` },
                ...modelList.models.map((m) => ({ id: m.id, label: m.label, note: m.label !== m.id ? m.id : undefined })),
              ]}
              onPick={(id) => pickChoice('model', id)}
            />
            <ChoiceMenu
              title="思考程度"
              chip={effort || '思考'}
              inherited={!effort}
              value={effort}
              disabled={running}
              choices={[
                { id: '', label: '默认', note: `跟着 ${kind} 自己的配置走` },
                ...modelList.efforts.map((e) => ({ id: e, label: e })),
              ]}
              onPick={(id) => pickChoice('effort', id)}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
