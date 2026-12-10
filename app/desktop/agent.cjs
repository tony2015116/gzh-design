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
/** 以前的版本给 claude 写的 MCP 配置（可能带密钥），现在每轮清掉 */
const OLD_MCP_FILE = '.luobo-mcp.json';

/*
 * 萝卜里的 Agent 只改正文，不加载 MCP 服务器（和 agent.rs 一致）：
 * claude 用 --strict-mcp-config 且不给 --mcp-config；codex 把它配置里的服务器逐个 enabled=false。
 */
const validMcpName = (name) => /^[A-Za-z0-9_-]{1,64}$/.test(name);

/** ~/.codex/config.toml 里的 [mcp_servers.<名字>]（不含子表） */
function codexMcpNames(config) {
  const names = [];
  for (const line of String(config || '').split(/\r?\n/)) {
    const match = line.trim().match(/^\[mcp_servers\.([^\]]+)\]/);
    if (!match) continue;
    const name = match[1].replace(/^["']|["']$/g, '');
    if (validMcpName(name) && !names.includes(name)) names.push(name);
  }
  return names;
}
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
  return { models, current: tomlTopKey(config, 'model'), efforts };
}

/** 和 agent.rs 的 build_args 一致 */
function buildArgs(kind, dir, resume, opts = {}) {
  if (kind === CLAUDE) {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch',
      '--strict-mcp-config'];
    if (opts.model) args.push('--model', opts.model);
    if (opts.effort) args.push('--effort', opts.effort);
    if (resume) args.push('--resume', resume);
    return args;
  }
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write'];
  if (opts.model) args.push('-m', opts.model);
  // codex 没有 --effort；-c 的值按 TOML 解析，解析不了就当字符串，不加引号以免经过 cmd.exe 出错
  if (opts.effort) args.push('-c', `model_reasoning_effort=${opts.effort}`);
  for (const name of opts.codexMcpOff || []) args.push('-c', `mcp_servers.${name}.enabled=false`);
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

    run({ kind, articleId, markdown, guide, prompt, resume, files, model, effort }) {
      if (kind !== CLAUDE && kind !== CODEX) throw new Error(`不认识的 agent：${kind}`);
      if (!String(prompt || '').trim()) throw new Error('要说点什么它才知道改哪儿');
      const bin = resolveBin(kind);
      if (!bin) throw new Error(`没找到 ${kind}：PATH 和常见安装位置里都没有。装过的话，在终端里运行 \`${isWin ? 'where' : 'which'} ${kind}\` 看看。`);

      const dir = workspace(articleId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, ARTICLE_FILE), String(markdown ?? ''), 'utf8');
      for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(path.join(dir, name), String(guide ?? ''), 'utf8');
      syncExtras(dir, files);
      fs.rmSync(path.join(dir, OLD_MCP_FILE), { force: true });
      const opts = runOpts(kind, model, effort);
      if (kind === CODEX) {
        let config = '';
        try { config = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8'); } catch { /* 没配置 */ }
        opts.codexMcpOff = codexMcpNames(config);
      }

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
      const child = spawn(quote(bin), buildArgs(kind, dir, resume, opts).map(quote), {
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

module.exports = { createAgent, buildArgs, safeId, safeExtraPath, runOpts, modelsFor, tomlTopKey, codexMcpNames };
