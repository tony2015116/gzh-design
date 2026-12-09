/**
 * 把 claude / codex / gemini（agy）的结构化输出翻译成面板上的同一条时间线。
 * 三个 CLI 的事件格式毫无共同点，桌面端只负责逐行转发，理解它们是这里的事。
 * 解析规则参考 Mars 编辑器（whyubel1eve/Mars-Editor-APP，MIT License）的 src/store/agent.ts。
 */
import type { AgentKind, AgentRawEvent } from './agentBridge';

export type ToolAct = 'read' | 'edit' | 'search' | 'web' | 'run' | 'other';

/** 时间线上的一条 */
export interface Beat {
  role: 'you' | 'agent' | 'tool' | 'note' | 'fail';
  text: string;
  act?: ToolAct;
  /** 工具名：Read / Edit / shell … */
  verb?: string;
  bad?: boolean;
}

/** 翻译一行的结果 */
export interface Interpreted {
  beats: Beat[];
  /** 正在说的那句话又长了这么多（追加） */
  delta?: string;
  /** 正在说的那句话现在完整是这样（覆盖） */
  live?: string;
  /** 这句话说完了，最终文本是这个 */
  seal?: string;
  /** 这句话说完了，以已经累积的逐字输出为准 */
  flush?: boolean;
  /** 这一轮的完整回复；只在这一轮还什么都没说出来时才用（防止重复） */
  fallback?: string;
  /** 续接下一轮要用的会话 id */
  sessionId?: string;
  /** 这一轮结束了 */
  done?: boolean;
  /** 出错的原文，收起来，结束时统一说一次 */
  evidence?: string;
  failed?: boolean;
  /** 进程退出码；'stopped' 表示被用户停掉 */
  exitCode?: string;
}

const NOTHING: Interpreted = { beats: [] };

const clip = (text: string, max = 120) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** 工作目录里的绝对路径只显示文件名 */
function rel(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

const CLAUDE_ACTS: Record<string, ToolAct> = {
  Read: 'read',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  Glob: 'search',
  Grep: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Bash: 'run',
};

function describeTool(name: string, input: Record<string, unknown>): Beat {
  const pick = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const act = CLAUDE_ACTS[name] ?? 'other';
  const file = pick('file_path') || pick('path');
  if (file) return { role: 'tool', act, verb: name, text: rel(file) };
  const gist = pick('pattern') || pick('query') || pick('url') || pick('command') || pick('description');
  return { role: 'tool', act, verb: name, text: clip(gist) };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- 两个 CLI 的 JSON 结构没有类型定义 */

function fromClaude(obj: Record<string, any>): Interpreted {
  if (obj.type === 'result' || typeof obj.is_error === 'boolean') {
    if (obj.is_error) return { beats: [], evidence: String(obj.result ?? '这轮出错了'), failed: true, done: true };
    return { beats: [], done: true };
  }
  if (obj.type === 'system' && obj.subtype === 'init') {
    const model = typeof obj.model === 'string' ? obj.model : '';
    return {
      beats: [{ role: 'note', text: model ? `开始工作 · ${model}` : '开始工作' }],
      sessionId: typeof obj.session_id === 'string' ? obj.session_id : undefined,
    };
  }
  if (obj.type === 'stream_event') {
    const ev = obj.event as Record<string, any> | undefined;
    if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
      const text = String(ev.delta.text ?? '');
      return text ? { beats: [], delta: text } : NOTHING;
    }
    return NOTHING;
  }
  if (obj.type === 'assistant' && obj.message?.content) {
    // CLI 自己合成的消息（没登录、额度用完时）不是模型说的话，当作出错证据收起来
    if (obj.message.model === '<synthetic>') {
      const text = (obj.message.content as Record<string, any>[]).map((block) => block.text ?? '').join(' ').trim();
      return text ? { beats: [], evidence: text } : NOTHING;
    }
    const beats: Beat[] = [];
    const said: string[] = [];
    for (const block of obj.message.content as Record<string, any>[]) {
      if (block.type === 'text' && block.text?.trim()) said.push(block.text.trim());
      else if (block.type === 'tool_use') beats.push(describeTool(String(block.name ?? 'tool'), block.input ?? {}));
    }
    return said.length ? { beats, seal: said.join('\n\n') } : { beats };
  }
  return NOTHING;
}

function unwrapShell(command: string): string {
  const match = command.match(/^\S*(?:sh|zsh|bash|powershell(?:\.exe)?)\s+(?:-\w+\s+)*'([\s\S]*)'$/);
  return match ? match[1] : command;
}

/** 新版 codex：thread / turn / item 事件 */
function fromCodexItems(obj: Record<string, any>): Interpreted {
  switch (obj.type) {
    case 'thread.started':
      return { beats: [{ role: 'note', text: '开始工作' }], sessionId: typeof obj.thread_id === 'string' ? obj.thread_id : undefined };
    case 'turn.completed':
      return { beats: [], done: true };
    case 'turn.failed':
      return { beats: [], evidence: String(obj.error?.message ?? '这轮失败了'), failed: true, done: true };
    case 'error':
      return { beats: [], evidence: String(obj.message ?? '出错了'), failed: true };
    case 'item.updated': {
      const item = obj.item as Record<string, any> | undefined;
      return item?.type === 'agent_message' && typeof item.text === 'string' ? { beats: [], live: item.text } : NOTHING;
    }
    case 'item.completed': {
      const item = obj.item as Record<string, any> | undefined;
      if (!item) return NOTHING;
      switch (item.type) {
        case 'agent_message':
          return item.text?.trim() ? { beats: [], seal: String(item.text).trim() } : NOTHING;
        case 'command_execution': {
          const cmd = clip(unwrapShell(String(item.command ?? '')));
          const bad = typeof item.exit_code === 'number' && item.exit_code !== 0;
          return { beats: [{ role: 'tool', act: 'run', verb: 'shell', text: bad ? `${cmd}（退出 ${item.exit_code}）` : cmd, bad }] };
        }
        case 'file_change': {
          const files = (item.changes ?? []).map((c: Record<string, any>) => rel(String(c.path ?? '')));
          return files.length ? { beats: [{ role: 'tool', act: 'edit', verb: 'edit', text: files.join('、') }] } : NOTHING;
        }
        case 'web_search':
          return { beats: [{ role: 'tool', act: 'web', verb: 'search', text: clip(String(item.query ?? '')) }] };
        case 'error':
          return { beats: [], evidence: String(item.message ?? '出错了'), failed: true };
        default:
          return NOTHING;
      }
    }
    default:
      return NOTHING;
  }
}

/** codex exec --json：新旧两种格式都认，旧的是 {id, msg} */
function fromCodex(obj: Record<string, any>): Interpreted {
  if (!obj.msg) return typeof obj.type === 'string' ? fromCodexItems(obj) : NOTHING;
  const msg = obj.msg as Record<string, any>;
  switch (msg.type) {
    case 'agent_message':
      return msg.message?.trim() ? { beats: [], seal: String(msg.message).trim() } : NOTHING;
    case 'exec_command_begin': {
      const cmd = Array.isArray(msg.command) ? msg.command.join(' ') : String(msg.command ?? '');
      return { beats: [{ role: 'tool', act: 'run', verb: 'shell', text: clip(unwrapShell(cmd)) }] };
    }
    case 'patch_apply_begin': {
      const files = Object.keys(msg.changes ?? {}).map(rel);
      return files.length ? { beats: [{ role: 'tool', act: 'edit', verb: 'edit', text: files.join('、') }] } : NOTHING;
    }
    case 'error':
      return { beats: [], evidence: String(msg.message ?? '出错了'), failed: true };
    case 'task_complete':
      return { beats: [], done: true };
    default:
      return NOTHING;
  }
}

/* eslint-enable @typescript-eslint/no-explicit-any */

/* ---------------- gemini：Antigravity CLI（agy）的 stream-json ----------------
   事件：init（会话 id、模型）→ 若干 step_update（逐字回复、工具调用）→ result（每轮一次）。
   见 https://antigravity.google/docs/cli/headless/ */

function geminiAct(name: string): ToolAct {
  if (/web|url|fetch|browse|search_web|google/i.test(name)) return 'web';
  if (/read|view|open|cat/i.test(name)) return 'read';
  if (/write|edit|replace|create|patch|insert|delete/i.test(name)) return 'edit';
  if (/grep|find|glob|search|list|ls/i.test(name)) return 'search';
  if (/command|shell|run|terminal|exec/i.test(name)) return 'run';
  return 'other';
}

function describeGeminiTool(name: string, params: Record<string, unknown>): Beat {
  const act = geminiAct(name);
  const entries = Object.entries(params).filter(([, value]) => typeof value === 'string') as [string, string][];
  const file = entries.find(([key]) => /path|file|target/i.test(key));
  if (file) return { role: 'tool', act, verb: name, text: rel(file[1]) };
  const gist = entries.find(([key]) => /query|url|command|pattern|description/i.test(key));
  return { role: 'tool', act, verb: name, text: gist ? clip(gist[1]) : '' };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- agy 的 JSON 没有类型定义 */
function fromGemini(obj: Record<string, any>): Interpreted {
  if (obj.event === 'init') {
    const model = typeof obj.init?.model === 'string' ? obj.init.model : '';
    return {
      beats: [{ role: 'note', text: model ? `开始工作 · ${model}` : '开始工作' }],
      sessionId: typeof obj.conversation_id === 'string' ? obj.conversation_id : undefined,
    };
  }
  if (obj.event === 'step_update') {
    const step = (obj.step_update ?? {}) as Record<string, any>;
    if (step.step_type === 'agent_response') {
      if (typeof step.text_delta === 'string' && step.text_delta) return { beats: [], delta: step.text_delta };
      return step.state === 'DONE' ? { beats: [], flush: true } : NOTHING;
    }
    if (step.step_type === 'tool' && step.state === 'DONE') {
      const info = (step.tool_info ?? {}) as Record<string, any>;
      const name = String(info.name ?? step.tool_name ?? 'tool');
      const beat = describeGeminiTool(name, (info.parameters ?? {}) as Record<string, unknown>);
      if (info.error) {
        const why = String(info.error.message ?? info.error.type ?? '失败');
        return { beats: [{ ...beat, bad: true, text: beat.text ? `${beat.text}（${clip(why, 60)}）` : clip(why, 80) }] };
      }
      return { beats: [beat] };
    }
    return NOTHING;
  }
  if (obj.event === 'result') {
    const result = (obj.result ?? {}) as Record<string, any>;
    const fallback = typeof result.response === 'string' && result.response.trim() ? result.response.trim() : undefined;
    const sessionId = typeof result.conversation_id === 'string' ? result.conversation_id : undefined;
    if (result.status === 'SUCCESS') return { beats: [], done: true, fallback, sessionId };
    const error = result.error;
    const why = typeof error === 'string' ? error : String(error?.message ?? result.status ?? '这轮出错了');
    return { beats: [], done: true, fallback, sessionId, failed: true, evidence: why };
  }
  return NOTHING;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** 提示词是从 stdin 喂的，codex 每次都会提一句，不是消息 */
const OUR_OWN_NOISE = /^Reading (additional )?(prompt|input) from stdin/i;
const TRACING_PREFIX = /^\d{4}-\d\d-\d\dT[\d:.]+Z\s+(?:ERROR|WARN|INFO|DEBUG|TRACE)\s+[\w:]+:\s*/;

/** 翻译一条原始事件 */
export function interpret(event: AgentRawEvent): Interpreted {
  if (event.stream === 'exit') return { beats: [], done: true, exitCode: event.line };
  if (event.stream === 'stderr') {
    const line = event.line.replace(TRACING_PREFIX, '').trim();
    if (!line || OUR_OWN_NOISE.test(line)) return NOTHING;
    // stderr 里多数是日志，只有像报错的才当证据收着
    return /error|fail|denied|unauthori[sz]ed|authenticat|not logged|login|401|403|429|rate limit|ENOENT|无法|错误|失败/i.test(line)
      ? { beats: [], evidence: line }
      : NOTHING;
  }
  let obj: unknown;
  try {
    obj = JSON.parse(event.line);
  } catch {
    return NOTHING;
  }
  if (!obj || typeof obj !== 'object') return NOTHING;
  if (event.kind === 'claude') return fromClaude(obj as Record<string, unknown>);
  if (event.kind === 'gemini') return fromGemini(obj as Record<string, unknown>);
  return fromCodex(obj as Record<string, unknown>);
}

/* ---------------- 出错时说一句人话 ---------------- */

export interface Diagnosis {
  title: string;
  hint: string;
  /** 能直接复制去终端跑的命令 */
  command?: string;
}

export const AGENT_NAMES: Record<AgentKind, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini' };

/** 登录命令：agy 无界面模式用的是交互模式里登录后缓存的谷歌账号，所以先交互运行一次 */
export function loginCommand(kind: AgentKind): string {
  return kind === 'claude' ? 'claude' : kind === 'codex' ? 'codex login' : 'agy';
}

export function diagnose(kind: AgentKind, evidence: string[], exitCode?: string): Diagnosis {
  const text = evidence.join('\n');
  const name = AGENT_NAMES[kind];
  if (/not logged|log ?in|unauthori[sz]ed|401|invalid api key|authentication|credential/i.test(text)) {
    return { title: `${name} 还没登录`, hint: '在终端里运行下面的命令登录一次，再回来重试。', command: loginCommand(kind) };
  }
  if (/429|rate.?limit|usage limit|quota|额度/i.test(text)) {
    return { title: '额度用完或请求太频繁', hint: '等一会儿再试，或者换另一个 agent。' };
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|fetch failed|dns|proxy/i.test(text)) {
    return { title: '连不上服务', hint: '检查网络或代理设置；在终端里直接运行一次 CLI 看能不能用。' };
  }
  if (/model/i.test(text) && /not found|unknown|unsupported|invalid/i.test(text)) {
    return { title: '模型不可用', hint: '在 CLI 自己的配置里换一个模型。' };
  }
  const last = evidence[evidence.length - 1];
  return {
    title: exitCode && exitCode !== '0' ? `${name} 中途退出了（${exitCode}）` : `${name} 这轮出错了`,
    hint: last ? clip(last, 240) : '在终端里直接运行一次 CLI，看看它自己报什么错。',
  };
}
