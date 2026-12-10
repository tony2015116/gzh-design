'use strict';
/**
 * Electron 版的本机 agent（claude / codex）。和 Tauri 版 src-tauri/src/agent.rs 做同一件事、同样的参数：
 * 每篇文章一个工作目录，正文写进 article.md，CLI 在里面改，跑完页面读回来。
 * 做法参考 Mars 编辑器（whyubel1eve/Mars-Editor-APP，MIT License）。
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const CLAUDE = 'claude';
const CODEX = 'codex';
const ARTICLE_FILE = 'article.md';
const PROFILE_FILE = 'writer-profile.md';
const SKILLS_DIR = path.join('.claude', 'skills');
/** 萝卜里添加的 MCP 服务器，给 claude --mcp-config 用 */
const MCP_FILE = '.luobo-mcp.json';
const isWin = process.platform === 'win32';

/** macOS / Linux 从图形界面启动拿不到 shell 里的 PATH，借登录 shell 问一下 */
let cachedPath;
function loginPath() {
  if (cachedPath !== undefined) return cachedPath;
  cachedPath = process.env.PATH || '';
  if (!isWin) {
    try {
      const shell = process.env.SHELL || '/bin/sh';
      const fish = path.basename(shell) === 'fish';
      const out = spawnSync(shell, ['-l', '-i', '-c', fish ? 'string join : $PATH' : 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] });
      const line = String(out.stdout || '').split('\n').reverse().find((l) => l.includes('/'));
      if (line) cachedPath = line.trim();
    } catch { /* 用进程自己的 PATH */ }
  }
  return cachedPath;
}

function fallbackDirs() {
  const home = os.homedir();
  if (isWin) {
    return [
      process.env.APPDATA && path.join(process.env.APPDATA, 'npm'),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs'),
      path.join(home, '.local', 'bin'),
      path.join(home, 'scoop', 'shims'),
    ].filter(Boolean);
  }
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, '.npm-global/bin'), path.join(home, '.volta/bin')];
  try {
    for (const v of fs.readdirSync(path.join(home, '.nvm/versions/node'))) dirs.push(path.join(home, '.nvm/versions/node', v, 'bin'));
  } catch { /* 没装 nvm */ }
  return dirs;
}

function resolveBin(kind) {
  const names = isWin ? [`${kind}.exe`, `${kind}.cmd`, kind] : [kind];
  const dirs = [...loginPath().split(path.delimiter).filter(Boolean), ...fallbackDirs()];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      try { if (fs.statSync(file).isFile()) return file; } catch { /* 下一个 */ }
    }
  }
  return null;
}

/* ---------------- 模型和思考程度（和 agent.rs 一致） ---------------- */

const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['low', 'medium', 'high', 'xhigh'] };
const CLAUDE_MODELS = [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable']];

/** 模型名只许字母、数字和 . _ - : / @：它会进命令行，Windows 上 .cmd 还要经过 cmd.exe */
const validModel = (model) => typeof model === 'string' && model.length > 0 && model.length <= 80 && /^[A-Za-z0-9._\-:/@]+$/.test(model);

/** 空的表示「跟着 CLI 自己的配置走」；不合法的直接报错 */
function runOpts(kind, model, effort) {
  const pick = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
  const opts = { model: pick(model), effort: pick(effort) };
  if (opts.model && !validModel(opts.model)) throw new Error(`模型名不合法：${opts.model}`);
  if (opts.effort && !(EFFORTS[kind] || []).includes(opts.effort)) throw new Error(`${kind} 不支持这个思考程度：${opts.effort}`);
  return opts;
}

/** 不用 TOML 解析器读顶层的一个键：只看第一个 [表] 之前 */
function tomlTopKey(text, key) {
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) break;
    const at = line.indexOf('=');
    if (at < 0 || line.slice(0, at).trim() !== key) continue;
    const match = line.slice(at + 1).trim().match(/^"([^"]*)"/);
    return match ? match[1] : null;
  }
  return null;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** 模型菜单里放什么：claude 用别名；codex 照它自己读的配置和模型缓存 */
function modelsFor(kind, home = os.homedir()) {
  const efforts = EFFORTS[kind] || [];
  if (kind === CLAUDE) {
    const settings = readJson(path.join(home, '.claude', 'settings.json'));
    return {
      models: CLAUDE_MODELS.map(([id, label]) => ({ id, label })),
      current: settings && typeof settings.model === 'string' ? settings.model : null,
      efforts,
      mcp: mcpFor(kind, home),
    };
  }
  const dir = path.join(home, '.codex');
  let config = '';
  try { config = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8'); } catch { /* 没配置 */ }
  const pinned = tomlTopKey(config, 'model_catalog_json');
  const pinnedPath = pinned && (path.isAbsolute(pinned) ? pinned : path.join(dir, pinned));
  const catalog = readJson(pinnedPath && fs.existsSync(pinnedPath) ? pinnedPath : path.join(dir, 'models_cache.json'));
  const models = (catalog && Array.isArray(catalog.models) ? catalog.models : [])
    .filter((m) => m && validModel(m.slug))
    .map((m) => ({ id: m.slug, label: typeof m.display_name === 'string' ? m.display_name : m.slug }));
  return { models, current: tomlTopKey(config, 'model'), efforts, mcp: mcpFor(kind, home) };
}

/* ---------------- MCP（和 agent.rs 一致） ---------------- */

const validMcpName = (name) => typeof name === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(name);
const validKey = (key) => /^[A-Za-z0-9_-]{1,80}$/.test(key);
const strMap = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)])) : {});

/** 校验页面送来的 MCP 设置；不合法直接报错 */
function checkMcp(raw) {
  const mcp = raw && typeof raw === 'object' ? raw : {};
  const servers = (Array.isArray(mcp.servers) ? mcp.servers : []).map((item) => ({
    name: item && item.name,
    type: item && typeof item.type === 'string' ? item.type : undefined,
    command: item && typeof item.command === 'string' ? item.command : undefined,
    args: Array.isArray(item && item.args) ? item.args.map(String) : [],
    env: strMap(item && item.env),
    url: item && typeof item.url === 'string' ? item.url : undefined,
    headers: strMap(item && item.headers),
  }));
  const allow = Array.isArray(mcp.allow) ? mcp.allow : [];
  const block = Array.isArray(mcp.block) ? mcp.block : [];
  for (const s of servers) {
    if (!validMcpName(s.name)) throw new Error(`MCP 服务器名只能用字母、数字、_ 和 -：${s.name}`);
    const local = s.command !== undefined && s.command.trim() && s.url === undefined;
    const remote = s.command === undefined && s.url !== undefined && /^https?:\/\//.test(s.url);
    if (!local && !remote) throw new Error(`MCP 服务器 ${s.name} 要么写 command（本机启动），要么写 http(s) 的 url`);
    if (![...Object.keys(s.env), ...Object.keys(s.headers)].every(validKey)) throw new Error(`MCP 服务器 ${s.name} 的环境变量名或请求头名不合法`);
    const strings = [s.command, s.url, ...s.args, ...Object.values(s.env), ...Object.values(s.headers)].filter((v) => v !== undefined);
    if (strings.some((v) => /[\u0000-\u001f\u007f]/.test(v))) throw new Error(`MCP 服务器 ${s.name} 的配置里有换行或控制字符`);
  }
  const bad = [...allow, ...block].find((name) => !validMcpName(name));
  if (bad !== undefined) throw new Error(`MCP 服务器名不合法：${bad}`);
  return { servers, allow, block };
}

const mcpKind = (s) => (s.type === 'sse' ? 'sse' : s.url !== undefined ? 'http' : 'stdio');

function claudeMcpJson(servers) {
  const all = {};
  for (const s of servers) {
    all[s.name] = s.url !== undefined
      ? { type: mcpKind(s), url: s.url, ...(Object.keys(s.headers).length ? { headers: s.headers } : {}) }
      : { type: 'stdio', command: s.command, args: s.args, ...(Object.keys(s.env).length ? { env: s.env } : {}) };
  }
  return JSON.stringify({ mcpServers: all });
}

/** codex -c 的值用 TOML 单引号字面量：不用转义，也没有双引号（Windows 上经过 cmd.exe 最怕双引号） */
function tomlLit(value, server) {
  if (/['"]/.test(value)) throw new Error(`MCP 服务器 ${server} 的配置里有引号，codex 用不了（claude 可以）`);
  return `'${value}'`;
}
const tomlTable = (map, server) => `{${Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${tomlLit(v, server)}`).join(',')}}`;

function codexMcpOverrides(mcp) {
  const out = [];
  for (const s of mcp.servers) {
    const key = `mcp_servers.${s.name}`;
    if (mcpKind(s) === 'sse') continue; // codex 只认 streamable http
    if (s.url !== undefined) {
      out.push(`${key}.url=${tomlLit(s.url, s.name)}`);
      if (Object.keys(s.headers).length) out.push(`${key}.http_headers=${tomlTable(s.headers, s.name)}`);
    } else {
      out.push(`${key}.command=${tomlLit(s.command, s.name)}`);
      if (s.args.length) out.push(`${key}.args=[${s.args.map((a) => tomlLit(a, s.name)).join(',')}]`);
      if (Object.keys(s.env).length) out.push(`${key}.env=${tomlTable(s.env, s.name)}`);
    }
    out.push(`${key}.enabled=true`);
  }
  for (const name of mcp.block) out.push(`mcp_servers.${name}.enabled=false`);
  return out;
}

const shortCommand = (command) => path.basename(String(command || ''));
const shortUrl = (url) => String(url || '').replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0];

/** CLI 自己配好的 MCP 服务器：claude 读 ~/.claude.json 顶层 mcpServers，codex 读 config.toml 的 [mcp_servers.x] */
function codexMcpList(config) {
  const list = [];
  let current = null;
  for (const raw of String(config || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      current = null;
      const match = line.match(/^\[mcp_servers\.([^\]]+)\]/);
      if (!match) continue;
      const name = match[1].replace(/^["']|["']$/g, '');
      if (!validMcpName(name)) continue;
      current = list.find((item) => item.name === name) || null;
      if (!current) { current = { name, detail: '', disabled: false }; list.push(current); }
      continue;
    }
    const at = line.indexOf('=');
    if (!current || at < 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    const text = value.replace(/^["']/, '').split(/["']/)[0];
    if (key === 'command') current.detail = shortCommand(text);
    else if (key === 'url') current.detail = shortUrl(text);
    else if (key === 'enabled') current.disabled = value.startsWith('false');
  }
  return list;
}

function mcpFor(kind, home = os.homedir()) {
  if (kind === CLAUDE) {
    const json = readJson(path.join(home, '.claude.json'));
    const servers = json && json.mcpServers && typeof json.mcpServers === 'object' ? json.mcpServers : {};
    return Object.keys(servers).filter(validMcpName).sort().map((name) => {
      const item = servers[name] || {};
      return { name, detail: typeof item.url === 'string' ? shortUrl(item.url) : typeof item.command === 'string' ? shortCommand(item.command) : '', disabled: false };
    });
  }
  let config = '';
  try { config = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'); } catch { /* 没配置 */ }
  return codexMcpList(config);
}

/** 删 CLI 自己配置里的 MCP 服务器：用 CLI 自带的 `mcp remove`（和 agent.rs 一致） */
function mcpRemoveArgs(kind, name) {
  if (!validMcpName(name)) throw new Error(`MCP 服务器名不合法：${name}`);
  if (kind === CLAUDE) return ['mcp', 'remove', name, '-s', 'user'];
  if (kind === CODEX) return ['mcp', 'remove', name];
  throw new Error(`不认识的 agent：${kind}`);
}

/** 和 agent.rs 的 build_args 一致 */
function buildArgs(kind, dir, resume, opts = {}) {
  const mcp = opts.mcp || { servers: [], allow: [], block: [] };
  if (kind === CLAUDE) {
    const tools = ['Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch', ...[...mcp.servers.map((s) => s.name), ...mcp.allow].map((name) => `mcp__${name}`)].join(',');
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', 'acceptEdits', '--allowedTools', tools];
    if (mcp.block.length) args.push('--disallowedTools', mcp.block.map((name) => `mcp__${name}`).join(','));
    if (mcp.servers.length) args.push('--mcp-config', path.join(dir, MCP_FILE));
    if (opts.model) args.push('--model', opts.model);
    if (opts.effort) args.push('--effort', opts.effort);
    if (resume) args.push('--resume', resume);
    return args;
  }
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write'];
  if (opts.model) args.push('-m', opts.model);
  // codex 没有 --effort；-c 的值按 TOML 解析，解析不了就当字符串，不加引号以免经过 cmd.exe 出错
  if (opts.effort) args.push('-c', `model_reasoning_effort=${opts.effort}`);
  for (const item of codexMcpOverrides(mcp)) args.push('-c', item);
  args.push('-C', dir);
  if (resume) args.push('resume', resume);
  args.push('-');
  return args;
}

const safeId = (id) => String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

/** 和 agent.rs 的 safe_extra_path 一致：只能是 .claude/ 下的相对路径，或者写作档案 */
function safeExtraPath(rel) {
  const text = String(rel || '');
  if (!text || path.isAbsolute(text) || /^[a-zA-Z]:/.test(text)) return null;
  const parts = text.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) return null;
  if (parts[0] === '.claude' || (parts.length === 1 && parts[0] === PROFILE_FILE)) return path.join(...parts);
  return null;
}

/** 每轮重放 Skill 和写作档案，作者删掉的不留在目录里 */
function syncExtras(dir, files) {
  fs.rmSync(path.join(dir, SKILLS_DIR), { recursive: true, force: true });
  fs.rmSync(path.join(dir, PROFILE_FILE), { force: true });
  for (const file of Array.isArray(files) ? files : []) {
    const rel = safeExtraPath(file && file.path);
    if (!rel) throw new Error(`不允许写这个位置：${file && file.path}`);
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(file.content ?? ''), 'utf8');
  }
}

function createAgent({ dataDir, send }) {
  const running = new Map();
  let seq = 1;

  const workspace = (articleId) => {
    const id = safeId(articleId);
    if (!id) throw new Error('文章 id 不合法');
    return path.join(dataDir, 'agent', id);
  };

  const killTree = (child) => {
    if (isWin) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 已经结束 */ } }
    try { child.kill('SIGKILL'); } catch { /* 已经结束 */ }
  };

  return {
    probe: () => [CLAUDE, CODEX].map((kind) => ({ kind, bin: resolveBin(kind) })),

    models: (kind) => modelsFor(kind),

    mcpRemove(kind, name) {
      const args = mcpRemoveArgs(kind, name);
      const bin = resolveBin(kind);
      if (!bin) throw new Error(`没找到 ${kind}`);
      const viaShell = isWin && /\.cmd$/i.test(bin);
      const quote = (value) => (viaShell && /[\s&()^|<>]/.test(value) ? `"${value}"` : value);
      const out = spawnSync(quote(bin), args, { cwd: os.homedir(), env: { ...process.env, PATH: loginPath() }, encoding: 'utf8', windowsHide: true, shell: viaShell, timeout: 30000 });
      if (out.error) throw new Error(`启动不了 ${bin}：${out.error.message}`);
      if (out.status !== 0) throw new Error([out.stderr, out.stdout].map((t) => String(t || '').trim()).filter(Boolean).join('\n') || `${kind} mcp remove 没成功`);
    },

    run({ kind, articleId, markdown, guide, prompt, resume, files, model, effort, mcp }) {
      if (kind !== CLAUDE && kind !== CODEX) throw new Error(`不认识的 agent：${kind}`);
      if (!String(prompt || '').trim()) throw new Error('要说点什么它才知道改哪儿');
      const bin = resolveBin(kind);
      if (!bin) throw new Error(`没找到 ${kind}：PATH 和常见安装位置里都没有。装过的话，在终端里运行 \`${isWin ? 'where' : 'which'} ${kind}\` 看看。`);

      const dir = workspace(articleId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, ARTICLE_FILE), String(markdown ?? ''), 'utf8');
      for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(path.join(dir, name), String(guide ?? ''), 'utf8');
      syncExtras(dir, files);
      const opts = { ...runOpts(kind, model, effort), mcp: checkMcp(mcp) };
      const args = buildArgs(kind, dir, resume, opts);
      // claude 的 MCP 配置每轮重写；没有另加的服务器就删掉
      if (opts.mcp.servers.length) fs.writeFileSync(path.join(dir, MCP_FILE), claudeMcpJson(opts.mcp.servers), 'utf8');
      else fs.rmSync(path.join(dir, MCP_FILE), { force: true });

      const env = { ...process.env, PATH: loginPath() };
      const strip = kind === CLAUDE
        ? ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']
        : ['OPENAI_API_KEY', 'OPENAI_BASE_URL'];
      for (const key of strip) delete env[key];
      // Electron 自己的变量会让 node 写的 CLI 以 Electron 模式启动
      delete env.ELECTRON_RUN_AS_NODE;

      // .cmd 批处理只能经由 cmd.exe 启动，这时参数原样拼进命令行，带空格的路径要自己加引号。
      // 提示词走 stdin，参数里没有用户输入，不存在注入。
      const viaShell = isWin && /\.cmd$/i.test(bin);
      const quote = (value) => (viaShell && /[\s&()^|<>]/.test(value) ? `"${value}"` : value);
      const child = spawn(quote(bin), args.map(quote), {
        cwd: dir,
        env,
        windowsHide: true,
        detached: !isWin,
        shell: viaShell,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const runId = `run-${seq++}`;
      running.set(runId, child);
      const emit = (stream, line) => send({ runId, kind, stream, line });

      child.stdin.on('error', () => undefined);
      child.stdin.end(String(prompt));
      readline.createInterface({ input: child.stderr }).on('line', (line) => { if (line.trim()) emit('stderr', line); });
      readline.createInterface({ input: child.stdout }).on('line', (line) => { if (line.trim()) emit('stdout', line); });
      child.on('error', (error) => emit('stderr', `启动不了 ${bin}：${error.message}`));
      child.on('close', (code, signal) => {
        const stopped = !running.has(runId);
        running.delete(runId);
        emit('exit', stopped ? 'stopped' : String(code ?? signal ?? ''));
      });
      return { runId, dir };
    },

    read(articleId, file) {
      const name = !file || file === ARTICLE_FILE ? ARTICLE_FILE : file === PROFILE_FILE ? PROFILE_FILE : null;
      if (!name) throw new Error(`不能读这个文件：${file}`);
      return fs.readFileSync(path.join(workspace(articleId), name), 'utf8');
    },

    stop(runId) {
      const child = running.get(runId);
      if (!child) return;
      running.delete(runId);
      killTree(child);
    },
  };
}

module.exports = { createAgent, buildArgs, safeId, safeExtraPath, runOpts, modelsFor, tomlTopKey, checkMcp, claudeMcpJson, codexMcpList, mcpFor, mcpRemoveArgs };
