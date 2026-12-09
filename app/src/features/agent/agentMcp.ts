/**
 * Agent 的 MCP 服务器。
 *
 * 两种来源：
 * - CLI 自己配好的（~/.claude.json、~/.codex/config.toml）：照常加载，作者可以在面板里逐个关掉；
 * - 在萝卜里添加的：粘贴 MCP 服务器说明里常见的 {"mcpServers": {...}} 配置，claude 和 codex 都能用。
 *
 * 都存在本机 localStorage。
 */
import type { AgentKind, AgentMcpInfo, AgentMcpRequest, McpServerSpec } from './agentBridge';

export interface StoredMcpServer extends McpServerSpec {
  enabled: boolean;
}

export const MCP_SERVERS_KEY = 'gzh_agent_mcp_v1';
const offKey = (kind: AgentKind) => `gzh_agent_mcp_off_${kind}`;
export const MAX_MCP_SERVERS = 20;

const NAME = /^[A-Za-z0-9_-]{1,40}$/;
const KEY = /^[A-Za-z0-9_-]{1,80}$/;

function read<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 只在本次生效 */ }
}

export function loadMcpServers(): StoredMcpServer[] {
  const list = read<unknown>(MCP_SERVERS_KEY, []);
  return Array.isArray(list) ? list.filter((item): item is StoredMcpServer => Boolean(item) && typeof item.name === 'string') : [];
}

export function saveMcpServers(list: StoredMcpServer[]) {
  write(MCP_SERVERS_KEY, list);
}

/** CLI 自己配的服务器里，作者关掉的 */
export function loadMcpOff(kind: AgentKind): string[] {
  const list = read<unknown>(offKey(kind), []);
  return Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : [];
}

export function saveMcpOff(kind: AgentKind, names: string[]) {
  write(offKey(kind), [...new Set(names)].sort());
}

const strMap = (value: unknown, what: string, name: string): Record<string, string> | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`「${name}」的 ${what} 要写成 {"名字": "值"}。`);
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!KEY.test(key)) throw new Error(`「${name}」的 ${what} 里「${key}」不合法：只能用字母、数字、_ 和 -。`);
    out[key] = String(item);
  }
  return Object.keys(out).length ? out : undefined;
};

/** 把一项配置整理成萝卜认的样子；不合法直接报错，说清楚哪儿不对 */
export function normalizeMcpServer(name: string, raw: unknown): McpServerSpec {
  if (!NAME.test(name)) throw new Error(`服务器名「${name}」不合法：只能用字母、数字、_ 和 -，最多 40 个字符。`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`「${name}」的配置要是一个对象。`);
  const item = raw as Record<string, unknown>;
  const type = typeof item.type === 'string' ? item.type.toLowerCase() : undefined;
  const url = typeof item.url === 'string' ? item.url.trim() : typeof item.serverUrl === 'string' ? item.serverUrl.trim() : undefined;
  const command = typeof item.command === 'string' ? item.command.trim() : undefined;
  if (url && command) throw new Error(`「${name}」同时写了 command 和 url，只能二选一。`);
  if (url) {
    if (!/^https?:\/\//i.test(url)) throw new Error(`「${name}」的 url 要以 http:// 或 https:// 开头。`);
    return {
      name,
      type: type === 'sse' ? 'sse' : 'http',
      url,
      ...(strMap(item.headers, 'headers', name) ? { headers: strMap(item.headers, 'headers', name) } : {}),
    };
  }
  if (!command) throw new Error(`「${name}」要写 command（在本机启动的命令，比如 npx）或者 url（远程服务器地址）。`);
  if (item.args !== undefined && !Array.isArray(item.args)) throw new Error(`「${name}」的 args 要写成数组，比如 ["-y", "包名"]。`);
  const args = Array.isArray(item.args) ? item.args.map(String) : [];
  const env = strMap(item.env, 'env', name);
  return { name, type: 'stdio', command, ...(args.length ? { args } : {}), ...(env ? { env } : {}) };
}

/**
 * 解析粘贴进来的配置。认这些写法：
 *   {"mcpServers": {"名字": {...}}}（Claude / Cursor 等通用）
 *   {"servers": {"名字": {...}}}（VS Code）
 *   {"名字": {...}}
 * 只粘了一项（{"command": ...}）时用 fallbackName 当名字。
 */
export function parseMcpConfig(text: string, fallbackName = ''): McpServerSpec[] {
  let data: unknown;
  try {
    data = JSON.parse(text.trim().replace(/,\s*([}\]])/g, '$1'));
  } catch {
    throw new Error('不是有效的 JSON。粘贴 MCP 服务器说明里的 {"mcpServers": {...}} 那一段。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('配置要是一个 JSON 对象。');
  const root = data as Record<string, unknown>;
  const map = root.mcpServers ?? root.servers ?? root.mcp_servers;
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    return Object.entries(map as Record<string, unknown>).map(([name, raw]) => normalizeMcpServer(name, raw));
  }
  if ('command' in root || 'url' in root || 'serverUrl' in root) {
    if (!fallbackName.trim()) throw new Error('这段配置里没有服务器名，请在上面填一个名字。');
    return [normalizeMcpServer(fallbackName.trim(), root)];
  }
  const entries = Object.entries(root);
  if (!entries.length) throw new Error('配置是空的。');
  return entries.map(([name, raw]) => normalizeMcpServer(name, raw));
}

/** 加进列表：同名的替换（保留开关），新的默认打开 */
export function mergeMcpServers(list: StoredMcpServer[], added: McpServerSpec[]): StoredMcpServer[] {
  const next = [...list];
  for (const server of added) {
    const at = next.findIndex((item) => item.name === server.name);
    if (at >= 0) next[at] = { ...server, enabled: next[at].enabled };
    else next.push({ ...server, enabled: true });
  }
  if (next.length > MAX_MCP_SERVERS) throw new Error(`最多添加 ${MAX_MCP_SERVERS} 个 MCP 服务器。`);
  return next;
}

/** 列表里给作者看的一句说明（不显示参数和密钥） */
export function describeMcpServer(server: McpServerSpec): string {
  if (server.url) {
    const host = server.url.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0];
    return server.type === 'sse' ? `${host}（SSE）` : host;
  }
  const command = (server.command ?? '').split(/[\\/]/).pop() ?? '';
  const pkg = server.args?.find((arg) => !arg.startsWith('-'));
  return pkg ? `${command} ${pkg}` : command;
}

/**
 * 这一轮交给 CLI 的 MCP 设置。萝卜里加的和 CLI 自己配的同名时，用萝卜里的（并且不再当成 CLI 自己的去开关）。
 * codex 不认 SSE，萝卜里的 SSE 服务器只给 claude。
 */
export function buildMcpRequest(kind: AgentKind, own: StoredMcpServer[], cli: AgentMcpInfo[], off: string[]): AgentMcpRequest {
  const servers = own
    .filter((server) => server.enabled && (kind === 'claude' || server.type !== 'sse'))
    .map((server) => {
      const { enabled, ...spec } = server;
      void enabled;
      return spec;
    });
  const ownNames = new Set(own.map((server) => server.name));
  const theirs = cli.filter((server) => !ownNames.has(server.name) && !server.disabled);
  const offSet = new Set(off);
  return {
    servers,
    allow: theirs.filter((server) => !offSet.has(server.name)).map((server) => server.name),
    block: theirs.filter((server) => offSet.has(server.name)).map((server) => server.name),
  };
}

/** 这一轮开着的服务器个数（芯片上的数字） */
export function countActiveMcp(request: AgentMcpRequest): number {
  return request.servers.length + request.allow.length;
}
