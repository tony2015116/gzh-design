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
/** 面板上叫 Gemini，实际跑的是 Antigravity CLI（agy） */
const GEMINI = 'gemini';
const KINDS = [CLAUDE, CODEX, GEMINI];
const binName = (kind) => (kind === GEMINI ? 'agy' : kind);
const ARTICLE_FILE = 'article.md';
const PROFILE_FILE = 'writer-profile.md';
const SKILLS_DIR = path.join('.claude', 'skills');
const AGENTS_SKILLS_DIR = path.join('.agents', 'skills');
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
  const name = binName(kind);
  // agy 的提示词放在参数里，只认原生可执行文件：.cmd 会经由 cmd.exe，参数里的用户输入不安全
  const names = isWin ? (kind === GEMINI ? [`${name}.exe`] : [`${name}.exe`, `${name}.cmd`, name]) : [name];
  const dirs = [...loginPath().split(path.delimiter).filter(Boolean), ...fallbackDirs()];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      try { if (fs.statSync(file).isFile()) return file; } catch { /* 下一个 */ }
    }
  }
  return null;
}

/** 和 agent.rs 的 build_args 一致 */
function buildArgs(kind, dir, resume, prompt) {
  if (kind === GEMINI) {
    const args = ['-p', String(prompt ?? ''), '--output-format', 'stream-json', '--mode', 'accept-edits'];
    if (resume) args.push('--conversation', resume);
    return args;
  }
  if (kind === CLAUDE) {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Edit,MultiEdit,Write,Glob,Grep,TodoWrite,WebSearch,WebFetch'];
    if (resume) args.push('--resume', resume);
    return args;
  }
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'workspace-write', '-C', dir];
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
  if (parts[0] === '.claude' || parts[0] === '.agents' || (parts.length === 1 && parts[0] === PROFILE_FILE)) return path.join(...parts);
  return null;
}

/** 每轮重放 Skill 和写作档案，作者删掉的不留在目录里 */
function syncExtras(dir, files) {
  fs.rmSync(path.join(dir, SKILLS_DIR), { recursive: true, force: true });
  fs.rmSync(path.join(dir, AGENTS_SKILLS_DIR), { recursive: true, force: true });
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
    probe: () => KINDS.map((kind) => ({ kind, bin: resolveBin(kind) })),

    run({ kind, articleId, markdown, guide, prompt, resume, files }) {
      if (!KINDS.includes(kind)) throw new Error(`不认识的 agent：${kind}`);
      if (!String(prompt || '').trim()) throw new Error('要说点什么它才知道改哪儿');
      const bin = resolveBin(kind);
      if (!bin) throw new Error(`没找到 ${binName(kind)}：PATH 和常见安装位置里都没有。装过的话，在终端里运行 \`${isWin ? 'where' : 'which'} ${binName(kind)}\` 看看。`);

      const dir = workspace(articleId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, ARTICLE_FILE), String(markdown ?? ''), 'utf8');
      for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(path.join(dir, name), String(guide ?? ''), 'utf8');
      syncExtras(dir, files);

      const env = { ...process.env, PATH: loginPath() };
      // agy 用交互登录缓存的谷歌账号，不读这些 key，不动它们
      const strip = kind === CLAUDE
        ? ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS']
        : kind === CODEX ? ['OPENAI_API_KEY', 'OPENAI_BASE_URL'] : [];
      for (const key of strip) delete env[key];
      // Electron 自己的变量会让 node 写的 CLI 以 Electron 模式启动
      delete env.ELECTRON_RUN_AS_NODE;

      // .cmd 批处理只能经由 cmd.exe 启动，这时参数原样拼进命令行，带空格的路径要自己加引号。
      // claude / codex 的提示词走 stdin，参数里没有用户输入；agy 只认 .exe（见 resolveBin），从不经过 shell。
      const viaStdin = kind !== GEMINI;
      const viaShell = isWin && /\.cmd$/i.test(bin);
      if (viaShell && !viaStdin) throw new Error('agy 必须是可执行文件，不能经由 .cmd 启动');
      const quote = (value) => (viaShell && /[\s&()^|<>]/.test(value) ? `"${value}"` : value);
      const child = spawn(quote(bin), buildArgs(kind, dir, resume, prompt).map(quote), {
        cwd: dir,
        env,
        windowsHide: true,
        detached: !isWin,
        shell: viaShell,
        stdio: [viaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
      const runId = `run-${seq++}`;
      running.set(runId, child);
      const emit = (stream, line) => send({ runId, kind, stream, line });

      if (viaStdin) {
        child.stdin.on('error', () => undefined);
        child.stdin.end(String(prompt));
      }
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

module.exports = { createAgent, buildArgs, safeId, safeExtraPath };
