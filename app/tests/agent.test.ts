import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diagnose, interpret } from '../src/features/agent/agentEvents';
import { AGENT_GUIDE, withContext } from '../src/features/agent/agentGuide';
import type { AgentKind } from '../src/features/agent/agentBridge';

const line = (kind: AgentKind, value: unknown, stream: 'stdout' | 'stderr' | 'exit' = 'stdout') => interpret({
  runId: 'run-1',
  kind,
  stream,
  line: typeof value === 'string' ? value : JSON.stringify(value),
});

test('claude：开场拿到会话 id，逐字输出累加，整段说完以最终文本为准', () => {
  const init = line('claude', { type: 'system', subtype: 'init', session_id: 'sess-9', model: 'claude-x' });
  assert.equal(init.sessionId, 'sess-9');
  assert.match(init.beats[0].text, /claude-x/);

  const delta = line('claude', { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '我先' } } });
  assert.equal(delta.delta, '我先');

  const said = line('claude', {
    type: 'assistant',
    message: { content: [
      { type: 'text', text: '我先读一下文章。' },
      { type: 'tool_use', name: 'Read', input: { file_path: '/Users/me/agent/abc/article.md' } },
    ] },
  });
  assert.equal(said.seal, '我先读一下文章。');
  assert.deepEqual(said.beats[0], { role: 'tool', act: 'read', verb: 'Read', text: 'article.md' }, '工具只显示文件名');

  assert.equal(line('claude', { type: 'result', is_error: false }).done, true);
  const failed = line('claude', { type: 'result', is_error: true, result: 'Invalid API key' });
  assert.equal(failed.failed, true);
  assert.equal(failed.evidence, 'Invalid API key');
});

test('claude：真实 CLI 没登录时的输出 —— 合成消息不当成回复，结束时诊断为没登录', () => {
  // 下面两行取自真实 claude CLI 在未登录环境里的输出
  const synthetic = line('claude', { type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: "Authentication error · Claude Code isn't signed in" }] } });
  assert.equal(synthetic.seal, undefined);
  assert.match(synthetic.evidence ?? '', /Authentication error/);
  const result = line('claude', { type: 'result', subtype: 'success', is_error: true, result: "Authentication error · Claude Code isn't signed in" });
  assert.equal(result.failed, true);
  const verdict = diagnose('claude', [synthetic.evidence!, result.evidence!], '1');
  assert.match(verdict.title, /没登录/);
  assert.equal(verdict.command, 'claude');
});

test('codex：新旧两种事件格式都认', () => {
  assert.equal(line('codex', { type: 'thread.started', thread_id: 't-1' }).sessionId, 't-1');
  assert.equal(line('codex', { type: 'item.completed', item: { type: 'agent_message', text: '改好了' } }).seal, '改好了');
  const edit = line('codex', { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'C:\\Users\\me\\agent\\abc\\article.md' }] } });
  assert.equal(edit.beats[0].text, 'article.md');
  const cmd = line('codex', { type: 'item.completed', item: { type: 'command_execution', command: "/bin/zsh -lc 'cat article.md'", exit_code: 1 } });
  assert.equal(cmd.beats[0].bad, true);
  assert.match(cmd.beats[0].text, /^cat article\.md（退出 1）$/, '去掉 shell 外壳');
  assert.equal(line('codex', { type: 'turn.completed' }).done, true);
  // 旧格式
  assert.equal(line('codex', { id: '0', msg: { type: 'agent_message', message: '旧版' } }).seal, '旧版');
  assert.equal(line('codex', { id: '0', msg: { type: 'task_complete' } }).done, true);
});

test('stderr：日志不上时间线，像报错的收作证据；自己喂 stdin 的提示不算', () => {
  assert.deepEqual(line('codex', 'Reading prompt from stdin...', 'stderr').beats, []);
  assert.equal(line('codex', 'Reading prompt from stdin...', 'stderr').evidence, undefined);
  assert.equal(line('codex', '2026-01-01T00:00:00.000Z INFO codex_core: starting', 'stderr').evidence, undefined);
  assert.equal(line('claude', 'Error: not logged in', 'stderr').evidence, 'Error: not logged in');
  assert.equal(line('claude', '不是 JSON 的一行').beats.length, 0);
  assert.equal(line('claude', 'stopped', 'exit').exitCode, 'stopped');
});

test('出错时说人话：没登录给出登录命令，限流、网络各有提示', () => {
  const auth = diagnose('codex', ['401 Unauthorized']);
  assert.equal(auth.command, 'codex login');
  assert.match(diagnose('claude', ['Invalid API key · Please run /login']).title, /没登录/);
  assert.match(diagnose('claude', ['429 rate_limit_error']).title, /额度|频繁/);
  assert.match(diagnose('codex', ['getaddrinfo ENOTFOUND api.openai.com']).title, /连不上/);
  assert.match(diagnose('codex', [], '2').title, /退出了（2）/);
});

test('给 agent 的说明：只改 article.md，并附上萝卜的语法', () => {
  assert.match(AGENT_GUIDE, /article\.md/);
  assert.match(AGENT_GUIDE, /## 1\. 标题/, '附了 typesetting-syntax.md');
  assert.match(withContext('拟三个标题', '我的文章'), /「我的文章」[\s\S]*拟三个标题$/);
});

test('Electron 版启动参数和 Tauri 版一致：不给 shell、只能写工作目录、提示词走 stdin', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildArgs, safeId } = require('../desktop/agent.cjs') as {
    buildArgs: (kind: string, dir: string, resume?: string) => string[];
    safeId: (id: string) => string;
  };
  const claude = buildArgs('claude', '/w');
  assert.equal(claude[claude.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.ok(!claude[claude.indexOf('--allowedTools') + 1].includes('Bash'));
  assert.ok(buildArgs('claude', '/w', 's1').includes('--resume'));
  const codex = buildArgs('codex', '/w', 't1');
  assert.equal(codex[codex.indexOf('--sandbox') + 1], 'workspace-write');
  assert.ok(codex.indexOf('--json') < codex.indexOf('resume'));
  assert.equal(codex[codex.length - 1], '-');
  assert.ok(!codex.some((arg) => arg.includes('dangerously')));
  assert.equal(safeId('../../etc'), 'etc');
});

test('Skill 和文风放进工作目录：目录名合法且不重名，参考资料不越界，档案可关', async () => {
  const { buildExtras, buildGuide, skillPrompt, skillDirName } = await import('../src/features/agent/agentGuide');
  const used = new Set<string>();
  assert.equal(skillDirName('Title Maker!', used), 'title-maker');
  assert.equal(skillDirName('title maker', used), 'title-maker-2', '重名加序号');
  assert.equal(skillDirName('标题生成', used), 'skill', '纯中文名换成合法目录名');

  const extras = buildExtras([
    { id: 'a', name: '标题生成', displayName: '标题生成器', description: '拟 5 个标题', body: '按下面规则拟标题', output: 'panel', references: [{ path: '../../secret.md', text: 'ref' }, { path: 'refs/style.md', text: 'style' }] },
    { id: 'b', name: 'polish', displayName: '润色', description: '改得更顺', body: '逐段润色', output: 'rewrite', references: [] },
  ], '# 文风\n\n- 标题别用问句\n');

  const paths = extras.files.map((file) => file.path);
  assert.deepEqual(paths, [
    '.claude/skills/skill/SKILL.md',
    '.claude/skills/skill/secret.md',
    '.claude/skills/skill/refs/style.md',
    '.claude/skills/polish/SKILL.md',
    'writer-profile.md',
  ]);
  assert.ok(paths.every((path) => !path.includes('..')));
  const skillMd = extras.files[0].content;
  assert.match(skillMd, /^---\nname: skill\ndescription: "「标题生成器」拟 5 个标题"\n---\n\n按下面规则拟标题/);

  const guide = buildGuide(extras);
  assert.match(guide, /「标题生成器」—— `\.claude\/skills\/skill\/SKILL\.md`.*写在回复里/);
  assert.match(guide, /「润色」.*直接改 article\.md/);
  assert.match(guide, /writer-profile\.md` 是作者长期的写作偏好/);
  assert.match(guide, /只改 `article\.md`（以及下面说的 `writer-profile\.md`）/);

  const off = buildExtras([], null);
  assert.equal(off.files.length, 0);
  assert.doesNotMatch(buildGuide(off), /writer-profile|作者的 Skill/, '没 Skill、档案关掉时不提');

  assert.match(skillPrompt(extras.skills[0], ''), /不要改 article\.md/);
  assert.match(skillPrompt(extras.skills[1], '语气轻松点'), /直接改 article\.md[\s\S]*另外：语气轻松点$/);
});

test('Electron 版：附带文件只能落在 .claude/ 或文风，每轮重放、删掉的不留', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { safeExtraPath, createAgent } = require('../desktop/agent.cjs') as {
    safeExtraPath: (rel: string) => string | null;
    createAgent: (options: { dataDir: string; send: () => void }) => unknown;
  };
  assert.ok(safeExtraPath('.claude/skills/a/SKILL.md'));
  assert.ok(safeExtraPath('writer-profile.md'));
  for (const bad of ['article.md', 'CLAUDE.md', '../x', '.claude/../../x', '/etc/passwd', 'C:\\x', '']) {
    assert.equal(safeExtraPath(bad), null, bad);
  }
  assert.equal(typeof createAgent, 'function');
});

test('模型和思考程度：没选不带参数；选了按各自 CLI 的写法；进命令行的东西要干净', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { buildArgs, runOpts, modelsFor, tomlTopKey } = require('../desktop/agent.cjs') as {
    buildArgs: (kind: string, dir: string, resume?: string, opts?: { model?: string; effort?: string }) => string[];
    runOpts: (kind: string, model?: string, effort?: string) => { model?: string; effort?: string };
    modelsFor: (kind: string, home?: string) => { models: Array<{ id: string; label: string }>; current: string | null; efforts: string[] };
    tomlTopKey: (text: string, key: string) => string | null;
  };
  assert.ok(!buildArgs('codex', '/w', undefined, runOpts('codex', '', ' ')).includes('-m'));
  const codex = buildArgs('codex', '/w', 't-1', runOpts('codex', ' gpt-6.2-sol ', 'xhigh'));
  assert.equal(codex[codex.indexOf('-m') + 1], 'gpt-6.2-sol');
  assert.ok(codex.includes('model_reasoning_effort=xhigh'));
  assert.ok(codex.indexOf('-m') < codex.indexOf('resume'));
  const claude = buildArgs('claude', '/w', undefined, runOpts('claude', 'opus', 'max'));
  assert.equal(claude[claude.indexOf('--model') + 1], 'opus');
  assert.equal(claude[claude.indexOf('--effort') + 1], 'max');
  assert.throws(() => runOpts('codex', 'gpt & calc'), /模型名不合法/);
  assert.throws(() => runOpts('codex', undefined, 'max'), /不支持/);

  assert.equal(tomlTopKey('model_provider = "x"\nmodel = "deepseek-v4" # c\n[p]\nmodel = "no"', 'model'), 'deepseek-v4');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
  fs.mkdirSync(path.join(home, '.codex'));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "gpt-6.2-sol"\n');
  fs.writeFileSync(path.join(home, '.codex', 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6.2-sol', display_name: 'GPT-6.2 Sol' }, { slug: 'bad name' }] }));
  const list = modelsFor('codex', home);
  assert.equal(list.current, 'gpt-6.2-sol');
  assert.deepEqual(list.models, [{ id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }]);
  assert.deepEqual(list.efforts, ['low', 'medium', 'high', 'xhigh']);
  assert.ok(modelsFor('claude', home).models.some((m) => m.id === 'opus'));
  assert.deepEqual(modelsFor('codex', path.join(home, 'none')).models, [], '没有配置就只给「默认」');
});

test('agent 新加的网络图片才转存：原有的、公众号图床上的、本地的都不动', async () => {
  const { newWebImages } = await import('../src/features/agent/agentImages');
  const { rehostImages } = await import('../src/features/import/importFromUrl');
  const before = '# 标题\n\n![旧图](https://picgo.example/old.png)\n\n![公众号](https://mmbiz.qpic.cn/a.jpg)\n';
  const after = `${before}\n![排字托盘](https://upload.wikimedia.org/x/Metal_typesetting.jpg)\n\n![本地](data:image/png;base64,AAAA)\n\n![新公众号图](https://mmbiz.qpic.cn/b.jpg)\n\n![排字托盘](https://upload.wikimedia.org/x/Metal_typesetting.jpg)\n`;
  const fresh = newWebImages(before, after);
  assert.deepEqual(fresh, ['https://upload.wikimedia.org/x/Metal_typesetting.jpg'], '同一张出现两次只转一次');

  const downloaded: string[] = [];
  const result = await rehostImages(after, {
    only: (src) => fresh.includes(src),
    download: async (src) => { downloaded.push(src); return new Blob(['x'], { type: 'image/jpeg' }); },
    upload: async () => 'https://picgo.example/new.jpg',
  });
  assert.deepEqual(downloaded, ['https://upload.wikimedia.org/x/Metal_typesetting.jpg']);
  assert.equal(result.uploaded, 1);
  assert.equal((result.markdown.match(/picgo\.example\/new\.jpg/g) || []).length, 2, '两处都换成图床地址');
  assert.match(result.markdown, /picgo\.example\/old\.png/, '原有的图不动');
  assert.doesNotMatch(result.markdown, /wikimedia/);

  const failed = await rehostImages(after, {
    only: (src) => fresh.includes(src),
    download: async () => { throw new Error('PicGo 没开'); },
    upload: async () => 'never',
  });
  assert.equal(failed.failed, 1);
  assert.equal(failed.firstError, 'PicGo 没开');
  assert.match(failed.markdown, /wikimedia/, '失败的保留原地址');
});

test('MCP：粘贴的配置认几种常见写法，不合法的说清楚哪儿不对', async () => {
  const { parseMcpConfig, mergeMcpServers, describeMcpServer } = await import('../src/features/agent/agentMcp');
  const claudeStyle = parseMcpConfig(`{
    "mcpServers": {
      "fetch": { "command": "uvx", "args": ["mcp-server-fetch"] },
      "context7": { "type": "http", "url": "https://mcp.context7.com/mcp", "headers": { "CONTEXT7_API_KEY": "k" } },
    }
  }`);
  assert.deepEqual(claudeStyle, [
    { name: 'fetch', type: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] },
    { name: 'context7', type: 'http', url: 'https://mcp.context7.com/mcp', headers: { CONTEXT7_API_KEY: 'k' } },
  ], '多余的逗号也能认');
  assert.equal(parseMcpConfig('{"servers":{"gh":{"type":"sse","url":"https://x.dev/sse"}}}')[0].type, 'sse', 'VS Code 写法');
  assert.equal(parseMcpConfig('{"notion":{"command":"npx","args":["-y","@notionhq/notion-mcp-server"],"env":{"NOTION_TOKEN":"t"}}}')[0].env?.NOTION_TOKEN, 't');
  assert.equal(parseMcpConfig('{"command":"npx","args":["-y","pkg"]}', 'solo')[0].name, 'solo', '只粘一项时用填的名字');
  assert.throws(() => parseMcpConfig('{"command":"npx"}'), /起个名字|填一个名字/);
  assert.throws(() => parseMcpConfig('不是 json'), /不是有效的 JSON/);
  assert.throws(() => parseMcpConfig('{"mcpServers":{"a b":{"command":"x"}}}'), /服务器名「a b」不合法/);
  assert.throws(() => parseMcpConfig('{"mcpServers":{"a":{"command":"x","url":"https://y"}}}'), /二选一/);
  assert.throws(() => parseMcpConfig('{"mcpServers":{"a":{"url":"ftp://y"}}}'), /http/);
  assert.throws(() => parseMcpConfig('{"mcpServers":{"a":{"args":["x"]}}}'), /command/);
  assert.throws(() => parseMcpConfig('{"mcpServers":{"a":{"command":"x","args":"-y pkg"}}}'), /数组/);

  const list = mergeMcpServers([{ name: 'fetch', type: 'stdio', command: 'old', enabled: false }], claudeStyle);
  assert.deepEqual(list.map((s) => [s.name, s.command ?? s.url, s.enabled]), [['fetch', 'uvx', false], ['context7', 'https://mcp.context7.com/mcp', true]], '同名替换但保留开关，新的默认开');
  assert.equal(describeMcpServer(claudeStyle[0]), 'uvx mcp-server-fetch');
  assert.equal(describeMcpServer(claudeStyle[1]), 'mcp.context7.com', '不显示密钥');
});

test('MCP：每轮交给 CLI 的设置——萝卜里加的开着才带，CLI 自己的可以关，同名用萝卜里的', async () => {
  const { buildMcpRequest, countActiveMcp } = await import('../src/features/agent/agentMcp');
  const own = [
    { name: 'fetch', type: 'stdio' as const, command: 'uvx', enabled: true },
    { name: 'off', type: 'stdio' as const, command: 'x', enabled: false },
    { name: 'legacy', type: 'sse' as const, url: 'https://x.dev/sse', enabled: true },
    { name: 'github', type: 'http' as const, url: 'https://mine.dev', enabled: true },
  ];
  const cli = [
    { name: 'github', detail: 'api.githubcopilot.com', disabled: false },
    { name: 'linear', detail: 'mcp.linear.app', disabled: false },
    { name: 'slack', detail: 'npx', disabled: false },
    { name: 'dead', detail: 'npx', disabled: true },
  ];
  const claude = buildMcpRequest('claude', own, cli, ['slack']);
  assert.deepEqual(claude.servers.map((s) => s.name), ['fetch', 'legacy', 'github']);
  assert.ok(!('enabled' in claude.servers[0]), '开关不传给桌面端');
  assert.deepEqual(claude.allow, ['linear']);
  assert.deepEqual(claude.block, ['slack']);
  assert.equal(countActiveMcp(claude), 4);
  const codex = buildMcpRequest('codex', own, cli, []);
  assert.deepEqual(codex.servers.map((s) => s.name), ['fetch', 'github'], 'codex 不认 SSE');
  assert.deepEqual(codex.allow, ['linear', 'slack']);
});

test('MCP：时间线上显示成「服务器 · 工具」，连不上的服务器提一句', () => {
  const call = line('claude', { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__context7__get-library-docs', input: { libraryName: 'react' } }] } });
  assert.deepEqual(call.beats[0], { role: 'tool', act: 'mcp', verb: 'context7', text: 'get-library-docs · react' });
  const init = line('claude', { type: 'system', subtype: 'init', model: 'opus', session_id: 's', mcp_servers: [{ name: 'fetch', status: 'connected' }, { name: 'broken', status: 'failed' }, { name: 'notion', status: 'needs-auth' }] });
  assert.match(init.beats.map((b) => b.text).join('\n'), /MCP 没连上：broken[\s\S]*MCP 要先登录：notion/);
  assert.ok(!init.beats.some((b) => b.text?.includes('fetch')));
  const codex = line('codex', { type: 'item.completed', item: { type: 'mcp_tool_call', server: 'fetch', tool: 'fetch', arguments: { url: 'https://example.com' }, status: 'completed' } });
  assert.deepEqual(codex.beats[0], { role: 'tool', act: 'mcp', verb: 'fetch', text: 'fetch · https://example.com', bad: false });
  const old = line('codex', { id: '1', msg: { type: 'mcp_tool_call_begin', invocation: { server: 'fetch', tool: 'fetch', arguments: { url: 'https://a.b' } } } });
  assert.equal(old.beats[0].verb, 'fetch');
});

test('MCP：Electron 和 Tauri 的参数一致，读得到 CLI 自己配的服务器', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const agent = require('../desktop/agent.cjs');
  const mcp = agent.checkMcp({
    servers: [{ name: 'fetch', command: 'uvx', args: ['mcp-server-fetch'], env: { TOKEN: 'a b' } }, { name: 'docs', url: 'https://x.dev/mcp', headers: { 'X-Key': 'k' } }],
    allow: ['github'],
    block: ['slack'],
  });
  const claude: string[] = agent.buildArgs('claude', '/w', null, { mcp });
  assert.equal(claude[claude.indexOf('--allowedTools') + 1].split(',').slice(-3).join(','), 'mcp__fetch,mcp__docs,mcp__github');
  assert.equal(claude[claude.indexOf('--disallowedTools') + 1], 'mcp__slack');
  assert.equal(claude[claude.indexOf('--mcp-config') + 1], path.join('/w', '.luobo-mcp.json'));
  const codex: string[] = agent.buildArgs('codex', '/w', 't-1', { mcp });
  const sets = codex.filter((_, i) => codex[i - 1] === '-c');
  assert.ok(sets.includes("mcp_servers.fetch.env={TOKEN='a b'}"));
  assert.ok(sets.includes("mcp_servers.docs.http_headers={X-Key='k'}"));
  assert.ok(sets.includes('mcp_servers.slack.enabled=false'));
  assert.ok(codex.indexOf("mcp_servers.fetch.command='uvx'") < codex.indexOf('resume'));
  assert.throws(() => agent.buildArgs('codex', '/w', null, { mcp: agent.checkMcp({ servers: [{ name: 'q', command: "a'b" }] }) }), /引号/);
  assert.throws(() => agent.checkMcp({ servers: [{ name: 'a', command: 'x', args: ['a\nb'] }] }), /换行/);
  assert.throws(() => agent.checkMcp({ allow: ['x;rm'] }), /不合法/);
  assert.deepEqual(JSON.parse(agent.claudeMcpJson(mcp.servers)).mcpServers.docs, { type: 'http', url: 'https://x.dev/mcp', headers: { 'X-Key': 'k' } });

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'luobo-mcp-'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' }, fs: { command: '/usr/bin/npx', args: ['secret'] } } }));
  fs.mkdirSync(path.join(home, '.codex'));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "x"\n[mcp_servers.context7]\ncommand = "npx"\n[mcp_servers.context7.env]\nK = "v"\n[mcp_servers."figma"]\nurl = "https://mcp.figma.com/mcp"\nenabled = false\n');
  assert.deepEqual(agent.mcpFor('claude', home), [{ name: 'fs', detail: 'npx', disabled: false }, { name: 'github', detail: 'api.githubcopilot.com', disabled: false }]);
  assert.deepEqual(agent.mcpFor('codex', home), [{ name: 'context7', detail: 'npx', disabled: false }, { name: 'figma', detail: 'mcp.figma.com', disabled: true }]);
  assert.deepEqual(agent.modelsFor('codex', home).mcp.map((m: { name: string }) => m.name), ['context7', 'figma']);
  fs.rmSync(home, { recursive: true, force: true });
});

test('MCP：删除 CLI 自己配置里的服务器，用 CLI 自带的 mcp remove，名字要干净', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mcpRemoveArgs } = require('../desktop/agent.cjs');
  assert.deepEqual(mcpRemoveArgs('claude', 'github'), ['mcp', 'remove', 'github', '-s', 'user']);
  assert.deepEqual(mcpRemoveArgs('codex', 'context7'), ['mcp', 'remove', 'context7']);
  assert.throws(() => mcpRemoveArgs('claude', 'x;rm -rf'), /不合法/);
  assert.throws(() => mcpRemoveArgs('gemini', 'x'), /不认识/);
});
