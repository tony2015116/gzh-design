/**
 * 把 claude / codex 的结构化输出翻译成面板上的同一条时间线。
 * 两个 CLI 的事件格式毫无共同点，桌面端只负责逐行转发，理解它们是这里的事。
 * 解析规则参考 Mars 编辑器（whyubel1eve/Mars-Editor-APP，MIT License）的 src/store/agent.ts。
 */
import type { AgentKind, AgentRawEvent } from './agentBridge';

export type ToolAct = 'read' | 'edit' | 'search' | 'web' | 'run' | 'mcp' | 'other';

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

/** 工具参数里挑一个最能说明在干什么的 */
function gistOf(input: Record<string, unknown>): string {
  const pick = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  return pick('query') || pick('url') || pick('path') || pick('file_path') || pick('libraryName') || pick('q') || pick('prompt') || pick('description');
}

function describeTool(name: string, input: Record<string, unknown>): Beat {
  // mcp__<服务器>__<工具>：显示成「服务器 · 工具」
  const mcp = name.match(/^mcp__(.+?)__(.+)$/);
  if (mcp) {
    const gist = gistOf(input);
    return { role: 'tool', act: 'mcp', verb: mcp[1], text: clip(gist ? `${mcp[2]} · ${gist}` : mcp[2]) };
  }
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
    // 连不上的 MCP 服务器提一句，不然作者只会觉得它「不用工具」
    const failed = (Array.isArray(obj.mcp_servers) ? obj.mcp_servers : [])
      .filter((server: Record<string, any>) => server && server.status && !['connected', 'pending', 'needs-auth'].includes(String(server.status)))
      .map((server: Record<string, any>) => String(server.name));
    const needsAuth = (Array.isArray(obj.mcp_servers) ? obj.mcp_servers : [])
      .filter((server: Record<string, any>) => server?.status === 'needs-auth')
      .map((server: Record<string, any>) => String(server.name));
    const notes: Beat[] = [];
    if (failed.length) notes.push({ role: 'note', text: `MCP 没连上：${failed.join('、')}（检查命令能不能在终端里跑通）` });
    if (needsAuth.length) notes.push({ role: 'note', text: `MCP 要先登录：${needsAuth.join('、')}（在终端里运行 claude，输入 /mcp 登录）` });
    return {
      beats: [{ role: 'note', text: model ? `开始工作 · ${model}` : '开始工作' }, ...notes],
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
        case 'mcp_tool_call': {
          const args = item.arguments && typeof item.arguments === 'object' ? gistOf(item.arguments) : '';
          const tool = String(item.tool ?? '');
          const bad = item.status === 'failed' || Boolean(item.error);
          const text = clip(args ? `${tool} · ${args}` : tool);
          return { beats: [{ role: 'tool', act: 'mcp', verb: String(item.server ?? 'mcp'), text: bad ? `${text}（失败）` : text, bad }] };
        }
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
    case 'mcp_tool_call_begin': {
      const call = (msg.invocation ?? {}) as Record<string, any>;
      const args = call.arguments && typeof call.arguments === 'object' ? gistOf(call.arguments) : '';
      const tool = String(call.tool ?? '');
      return { beats: [{ role: 'tool', act: 'mcp', verb: String(call.server ?? 'mcp'), text: clip(args ? `${tool} · ${args}` : tool) }] };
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
    return /error|fail|denied|unauthori[sz]ed|not logged|login|401|403|429|rate limit|ENOENT|无法|错误|失败/i.test(line)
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
  return event.kind === 'claude' ? fromClaude(obj as Record<string, unknown>) : fromCodex(obj as Record<string, unknown>);
}

/* ---------------- 出错时说一句人话 ---------------- */

export interface Diagnosis {
  title: string;
  hint: string;
  /** 能直接复制去终端跑的命令 */
  command?: string;
}

export function loginCommand(kind: AgentKind): string {
  return kind === 'claude' ? 'claude' : 'codex login';
}

export function diagnose(kind: AgentKind, evidence: string[], exitCode?: string): Diagnosis {
  const text = evidence.join('\n');
  const name = kind === 'claude' ? 'Claude Code' : 'Codex';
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
