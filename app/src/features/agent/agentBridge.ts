/**
 * 本机命令行 agent（claude / codex）的页面侧接口。
 * Electron 版由 desktop/preload.cjs 提供，Tauri 版由 src/desktop/tauriBridge.ts 提供，网页版没有。
 */
type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };

export type AgentKind = 'claude' | 'codex';

export interface AgentInfo {
  kind: AgentKind;
  /** 找到的可执行文件路径；没装就是 null */
  bin: string | null;
}

export interface AgentRunRequest {
  kind: AgentKind;
  articleId: string;
  /** 当前正文，写进工作目录的 article.md */
  markdown: string;
  /** 写进 CLAUDE.md / AGENTS.md 的说明 */
  guide: string;
  prompt: string;
  /** 续接上一轮对话 */
  resume?: string;
  /** 模型；不填 = 跟着 CLI 自己的配置 */
  model?: string;
  /** 思考程度；不填 = 跟着 CLI 自己的配置 */
  effort?: string;
  /** 作者的 Skill（.claude/skills/…）和文风（writer-profile.md），每轮重放 */
  files?: AgentFile[];
  /** 这一轮能用的 MCP 服务器 */
  mcp?: AgentMcpRequest;
}

/** 萝卜里添加的一个 MCP 服务器（标准 mcpServers 写法里的一项，加上名字） */
export interface McpServerSpec {
  name: string;
  /** stdio / http / sse；不写就按有没有 url 判断 */
  type?: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface AgentMcpRequest {
  /** 萝卜里加的、开着的 */
  servers: McpServerSpec[];
  /** CLI 自己配的、开着的（claude 要放行它的工具） */
  allow: string[];
  /** CLI 自己配的、作者关掉的 */
  block: string[];
}

/** CLI 自己配好的 MCP 服务器 */
export interface AgentMcpInfo {
  name: string;
  /** 命令名或网址主机，帮作者认出是哪个 */
  detail: string;
  /** 在 CLI 的配置里本来就停用了 */
  disabled: boolean;
}

export interface AgentFile {
  /** 相对工作目录的路径，只能在 .claude/ 下或者是 writer-profile.md */
  path: string;
  content: string;
}

/** 跑完能读回的文件 */
export type AgentReadable = 'article.md' | 'writer-profile.md';

export interface AgentRawEvent {
  runId: string;
  kind: AgentKind;
  stream: 'stdout' | 'stderr' | 'exit';
  line: string;
}

/** 模型菜单 */
export interface AgentModelList {
  models: Array<{ id: string; label: string }>;
  /** CLI 自己配置里写的模型（「默认」那一项说明用） */
  current: string | null;
  /** 这个 CLI 认的思考程度 */
  efforts: string[];
  /** CLI 自己配好的 MCP 服务器（旧版桌面端没有这一项） */
  mcp?: AgentMcpInfo[];
}

export interface AgentBridge {
  probe(): Promise<Result<AgentInfo[]>>;
  models(kind: AgentKind): Promise<Result<AgentModelList>>;
  /** 从 CLI 自己的配置里删一个 MCP 服务器（旧版桌面端没有） */
  mcpRemove?(kind: AgentKind, name: string): Promise<Result<void>>;
  run(request: AgentRunRequest): Promise<Result<{ runId: string; dir: string }>>;
  read(articleId: string, file?: AgentReadable): Promise<Result<string>>;
  stop(runId: string): Promise<Result<void>>;
  /** 订阅输出，返回取消订阅 */
  onEvent(callback: (event: AgentRawEvent) => void): () => void;
}

export function getAgentBridge(): AgentBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.agent ?? null : null;
}
