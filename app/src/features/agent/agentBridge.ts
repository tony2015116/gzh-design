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
}

export interface AgentRawEvent {
  runId: string;
  kind: AgentKind;
  stream: 'stdout' | 'stderr' | 'exit';
  line: string;
}

export interface AgentBridge {
  probe(): Promise<Result<AgentInfo[]>>;
  run(request: AgentRunRequest): Promise<Result<{ runId: string; dir: string }>>;
  read(articleId: string): Promise<Result<string>>;
  stop(runId: string): Promise<Result<void>>;
  /** 订阅输出，返回取消订阅 */
  onEvent(callback: (event: AgentRawEvent) => void): () => void;
}

export function getAgentBridge(): AgentBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.agent ?? null : null;
}
