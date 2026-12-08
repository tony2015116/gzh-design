import test from 'node:test';
import assert from 'node:assert/strict';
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
