/**
 * 本机命令行 agent（claude / codex）的页面侧接口。
 * 桌面版由 src/desktop/tauriBridge.ts 提供（Rust 端在 src-tauri/src/agent.rs），网页版没有。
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
  /** 允许运行命令（Skill 里的脚本要用）；默认允许 */
  allowCommands?: boolean;
  /** Skill 的完整文件夹（脚本、模板……），每轮复制进 .claude/skills/<dir>/ */
  skillFolders?: Array<{ id: string; dir: string; source?: string }>;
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
}

export interface AgentBridge {
  probe(): Promise<Result<AgentInfo[]>>;
  models(kind: AgentKind): Promise<Result<AgentModelList>>;
  run(request: AgentRunRequest): Promise<Result<{ runId: string; dir: string }>>;
  read(articleId: string, file?: AgentReadable): Promise<Result<string>>;
  stop(runId: string): Promise<Result<void>>;
  /** 订阅输出，返回取消订阅 */
  onEvent(callback: (event: AgentRawEvent) => void): () => void;
}

export function getAgentBridge(): AgentBridge | null {
  return typeof window !== 'undefined' ? window.gzhDesktop?.agent ?? null : null;
}
