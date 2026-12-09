/**
 * 本机命令行 agent（claude / codex）的页面侧接口。
 * Electron 版由 desktop/preload.cjs 提供，Tauri 版由 src/desktop/tauriBridge.ts 提供，网页版没有。
 */
type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: number };

/** gemini 实际跑的是 Antigravity CLI（agy）：谷歌已用它取代个人版 Gemini CLI */
export type AgentKind = 'claude' | 'codex' | 'gemini';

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
  /** 作者的 Skill（.claude/skills/…）和写作档案（writer-profile.md），每轮重放 */
  files?: AgentFile[];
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

export interface AgentBridge {
  probe(): Promise<Result<AgentInfo[]>>;
  run(request: AgentRunRequest): Promise<Result<{ runId: string; dir: string }>>;
  read(articleId: string, file?: AgentReadable): Promise<Result<string>>;
  stop(runId: string): Promise<Result<void>>;
  /** 订阅输出，返回取消订阅 */
  onEvent(callback: (event: AgentRawEvent) => void): () => void;
}

export function getAgentBridge(): AgentBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.agent ?? null : null;
}
