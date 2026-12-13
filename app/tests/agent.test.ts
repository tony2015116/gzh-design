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
  assert.match(guide, /「标题生成器」—— `\.claude\/skills\/skill\/SKILL\.md`/);
  assert.match(guide, /参考资料和脚本都可以用/);
  assert.match(guide, /writer-profile\.md` 是作者长期的写作偏好/);
  assert.match(guide, /只改 `article\.md`（以及下面说的 `writer-profile\.md`）/);

  const off = buildExtras([], null);
  assert.equal(off.files.length, 0);
  assert.doesNotMatch(buildGuide(off), /writer-profile|作者的 Skill/, '没 Skill、档案关掉时不提');

  // 不再按「改写全文 / 生成内容」区分：由 Agent 按 Skill 的目的决定改文章还是写在回复里
  assert.equal(skillPrompt(extras.skills[0], '').includes('直接改 article.md'), true);
  assert.match(skillPrompt(extras.skills[0], ''), /写在回复里，不要动 article\.md/);
  assert.match(skillPrompt(extras.skills[1], '语气轻松点'), /另外：语气轻松点$/);
});

test('agent 新加的网络图片和 Base64 图片才转存：原有的、公众号图床上的都不动', async () => {
  const { newAgentImages } = await import('../src/features/agent/agentImages');
  const { rehostImages } = await import('../src/features/import/importFromUrl');
  const before = '# 标题\n\n![旧图](https://picgo.example/old.png)\n\n![公众号](https://mmbiz.qpic.cn/a.jpg)\n';
  const after = `${before}\n![排字托盘](https://upload.wikimedia.org/x/Metal_typesetting.jpg)\n\n![本地](data:image/png;base64,AAAA)\n\n![新公众号图](https://mmbiz.qpic.cn/b.jpg)\n\n![排字托盘](https://upload.wikimedia.org/x/Metal_typesetting.jpg)\n`;
  const fresh = newAgentImages(before, after).filter((src) => src.startsWith('http'));
  assert.deepEqual(newAgentImages(before, after), ['https://upload.wikimedia.org/x/Metal_typesetting.jpg', 'data:image/png;base64,AAAA'], '同一张出现两次只转一次；新的 Base64 图也要转');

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


test('agent 嵌进正文的 Base64 图片：解开、传到图床、换成链接；原来就有的 Base64 不动', async () => {
  const { dataUrlToBlob, rehostAgentImages } = await import('../src/features/agent/agentImages');
  const blob = dataUrlToBlob('data:image/png;base64,iVBORw0K');
  assert.equal(blob.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
  assert.throws(() => dataUrlToBlob('https://x/y.png'), /data:/);

  const uploads: string[] = [];
  const { rehostImages } = await import('../src/features/import/importFromUrl');
  const before = '![旧](data:image/png;base64,OLD=)\n';
  const after = `${before}\n![雨天的猫](data:image/png;base64,iVBORw0K)\n`;
  const result = await rehostImages(after, {
    only: (src) => src.includes('iVBOR'),
    acceptData: true,
    download: async (src) => dataUrlToBlob(src),
    upload: async (b) => { uploads.push(b.type); return 'https://picgo.example/cat.png'; },
  });
  assert.deepEqual(uploads, ['image/png']);
  assert.match(result.markdown, /!\[雨天的猫\]\(<?https:\/\/picgo\.example\/cat\.png>?\)/);
  assert.match(result.markdown, /base64,OLD=/, '原来就有的不动');
  // 不开 acceptData 时（网页导入）照旧只认网络图片
  const web = await rehostImages(after, { download: async () => new Blob(['x']), upload: async () => 'u' });
  assert.equal(web.uploaded, 0);
  assert.equal(typeof rehostAgentImages, 'function');
});

test('萝卜代画：认出占位块，画好传图床后换成图片；没配生图模型时说清楚、占位块留着', async () => {
  const { findImageRequests, fulfillImageRequests } = await import('../src/features/agent/agentImageGen');
  const md = [
    '开头',
    '',
    '```luobo-image',
    '说明：雨天屋檐下的[黑猫]',
    '尺寸：竖图',
    '雨天里，一只黑猫蹲在屋檐下，看着水洼里的涟漪。',
    '水彩风格。',
    '```',
    '',
    '中间',
    '',
    '~~~luobo-image',
    '一杯冒热气的咖啡放在窗台上',
    '~~~',
    '',
    '```js',
    'const a = 1;',
    '```',
  ].join('\n');
  const found = findImageRequests(md);
  assert.equal(found.length, 2);
  assert.equal(found[0].size, '1024x1536');
  assert.equal(found[0].prompt, '雨天里，一只黑猫蹲在屋檐下，看着水洼里的涟漪。\n水彩风格。');
  assert.equal(found[1].size, '1536x1024', '没写尺寸默认横图');
  assert.equal(found[1].alt, '一杯冒热气的咖啡放在窗台上', '没写说明就用画面描述');

  const prompts: string[] = [];
  const done = await fulfillImageRequests(md, {
    config: { apiKey: 'k', baseUrl: 'https://api.example/v1', model: 'gpt-image-2' },
    generate: async (options) => {
      prompts.push(`${options.model}|${options.size}|${options.prompt.slice(0, 4)}`);
      if (options.prompt.includes('咖啡')) throw new Error('生图失败（HTTP 400）');
      return new Blob(['png'], { type: 'image/png' });
    },
    store: async () => 'https://picgo.example/cat.png',
  });
  assert.deepEqual(prompts, ['gpt-image-2|1024x1536|雨天里，', 'gpt-image-2|1536x1024|一杯冒热']);
  assert.equal(done.made, 1);
  assert.equal(done.failed, 1);
  assert.match(done.firstError!, /HTTP 400/);
  assert.match(done.markdown, /开头\n\n!\[雨天屋檐下的 黑猫\]\(https:\/\/picgo\.example\/cat\.png\)\n\n中间/);
  assert.match(done.markdown, /~~~luobo-image\n一杯冒热气/, '画失败的占位块留着');
  assert.match(done.markdown, /```js\nconst a = 1;\n```/, '别的代码块不动');

  const noModel = await fulfillImageRequests(md, { config: { apiKey: 'k', baseUrl: 'x', model: '' } });
  assert.equal(noModel.markdown, md);
  assert.match(noModel.firstError!, /生图模型/);
  const nothing = await fulfillImageRequests('没有占位块', { config: { apiKey: '', baseUrl: '', model: '' } });
  assert.equal(nothing.found, 0);
});

test('agent 说明：画图走「萝卜代画」占位块，不写 Base64', async () => {
  const { AGENT_GUIDE } = await import('../src/features/agent/agentGuide');
  assert.match(AGENT_GUIDE, /```luobo-image\n {2}说明：/);
  assert.match(AGENT_GUIDE, /不要把图片转成 Base64/);
});

test('草稿缓存写满：删掉旧草稿、做记号，下次启动以文章库为准；整篇替换不再因此失败', async () => {
  const store = new Map<string, string>();
  let full = false;
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { if (full && value.length > 20) throw new Error('QuotaExceededError'); store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    },
  });
  const { saveDraft, isDraftFresh, cacheReplace, loadUndoSnapshot } = await import('../src/services/draftStorage');
  assert.ok(saveDraft('旧正文'));
  assert.ok(isDraftFresh());
  full = true;
  const big = `![猫](data:image/png;base64,${'A'.repeat(100)})`;
  assert.equal(saveDraft(big), false);
  assert.equal(store.get('gzh_editor_draft'), undefined, '旧草稿删掉，免得下次启动拿它覆盖工作区里的正文');
  assert.equal(isDraftFresh(), false);
  // 替换图片：快照存不下也不抛错，旧快照也删掉
  store.set('gzh_editor_undo_snapshot', '{"label":"更早","markdown":"x","savedAt":1}');
  assert.doesNotThrow(() => cacheReplace('![猫](https://p/c.png)', { label: '替换文章图片', markdown: big, savedAt: 2 }));
  assert.equal(loadUndoSnapshot(), null);
  full = false;
  assert.ok(saveDraft('新正文'));
  assert.ok(isDraftFresh(), '写进去之后又可信了');
});

test('改文流程：存多套、同名覆盖、只有一套默认，删掉的 Skill 跳过', async () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    },
  });
  const { addFlow, loadFlows, removeFlow, toggleDefaultFlow, defaultFlowSkills } = await import('../src/features/agent/skillFlows');
  assert.throws(() => addFlow('  ', ['a']), /名字/);
  assert.throws(() => addFlow('空的', []), /选几个/);
  addFlow('公众号定稿', ['write', 'humanizer', 'check']);
  addFlow('只去 AI 味', ['humanizer']);
  const flows = addFlow('公众号定稿', ['humanizer', 'check']);
  assert.equal(flows.length, 2, '同名覆盖');
  assert.deepEqual(flows[0].skillIds, ['humanizer', 'check']);
  assert.deepEqual(defaultFlowSkills(['humanizer', 'check']), [], '还没有默认');
  toggleDefaultFlow(flows[0].id);
  toggleDefaultFlow(flows[1].id);
  assert.deepEqual(loadFlows().map((flow) => Boolean(flow.isDefault)), [false, true], '只有一套默认');
  toggleDefaultFlow(flows[0].id);
  assert.deepEqual(defaultFlowSkills(['check']), ['check'], '删掉的 Skill 跳过');
  toggleDefaultFlow(flows[0].id);
  assert.deepEqual(defaultFlowSkills(['humanizer', 'check']), [], '再点一次取消默认');
  assert.equal(removeFlow(flows[1].id).length, 1);
});

test('几个 Skill 按顺序用：提示里写清顺序和各自的位置；只有一个时和原来一样', async () => {
  const { skillsPrompt, skillPrompt } = await import('../src/features/agent/agentGuide');
  const a = { id: 'a', dir: 'writer', displayName: '改写', description: '', output: 'panel' as const };
  const b = { id: 'b', dir: 'humanizer-zh', displayName: '去 AI 味', description: '', output: 'panel' as const };
  const prompt = skillsPrompt([a, b], '语气轻松点');
  assert.match(prompt, /按顺序用下面 2 个 Skill/);
  assert.match(prompt, /1\. 「改写」—— \.claude\/skills\/writer\/SKILL\.md\n2\. 「去 AI 味」—— \.claude\/skills\/humanizer-zh\/SKILL\.md/);
  assert.match(prompt, /后一个在前一个的结果上继续/);
  assert.match(prompt, /另外：语气轻松点$/);
  assert.equal(skillsPrompt([a], 'x'), skillPrompt(a, 'x'));
});

test('没审完的改动按文章记着：切走再回来接着审；审完清掉', async () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    },
  });
  const { savePendingReview, getPendingReview, clearPendingReview, pendingReviewCounts } = await import('../src/features/agent/pendingReviews');
  assert.equal(getPendingReview('a1'), null);
  savePendingReview('a1', '改之前', -1);
  savePendingReview('a2', '另一篇改之前', 3);
  savePendingReview('a1', '改之前（采用了一处）', 2);
  assert.equal(getPendingReview('a1')?.original, '改之前（采用了一处）');
  assert.deepEqual(pendingReviewCounts(), { a1: 2, a2: 3 });
  clearPendingReview('a1');
  assert.deepEqual(pendingReviewCounts(), { a2: 3 });
  clearPendingReview('a2');
  assert.equal(store.has('luobo_pending_reviews'), false, '都审完了就不留记录');
  savePendingReview(undefined, 'x', 1);
  assert.deepEqual(pendingReviewCounts(), {});
});

test('数字和日期被改动时单独提醒；链接、图片地址里的数字不算', async () => {
  const { lostFigures, analyzeAgentEdit } = await import('../src/ai/aiOutputCheck');
  const before = '2024年我们涨了35%，花了1.2万元，用时 3 天。\n\n![图](https://x.com/img/2024/09.png)\n';
  assert.deepEqual(lostFigures(before, '2024年我们涨了30%，花了1.2万元，用时 3 天。\n'), ['35%']);
  assert.deepEqual(lostFigures(before, '我们涨了不少，花了很多钱。\n'), ['2024年', '35%', '1.2万元', '3 天']);
  assert.deepEqual(lostFigures(before, before.replace('我们', '团队')), []);
  const warnings = analyzeAgentEdit(before, before.replace('35%', '53%')).warnings.map((warning) => warning.message);
  assert.ok(warnings.some((message) => message.includes('35%')));
});

test('写作任务换成自己的 Skill：绑定、解绑；Skill 被删掉就回到内置提示词；推荐像做这件事的', async () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
    },
  });
  const { loadTaskSkills, setTaskSkill, boundSkill, suggestsTask } = await import('../src/features/agent/taskSkills');
  const skills = [{ id: 'imported:humanizer-zh' }, { id: 'imported:yuwen-check' }];
  assert.deepEqual(loadTaskSkills(), {});
  setTaskSkill('deai', 'imported:humanizer-zh');
  const map = setTaskSkill('check', 'imported:gone');
  assert.equal(boundSkill(map, 'deai', skills)?.id, 'imported:humanizer-zh');
  assert.equal(boundSkill(map, 'check', skills), null, 'Skill 被删掉了：用内置提示词');
  assert.equal(boundSkill(map, 'polish', skills), null);
  assert.deepEqual(setTaskSkill('deai', null), { check: 'imported:gone' });

  assert.ok(suggestsTask('deai', { displayName: 'humanizer-zh', description: '编辑中文文章中的空话、重复及模板化表达' }));
  assert.ok(suggestsTask('check', { displayName: 'yuwen-publish-precheck', description: '' }));
  assert.ok(suggestsTask('titles', { displayName: 'wechat-title-generator', description: '' }));
  assert.ok(!suggestsTask('titles', { displayName: 'humanizer-zh', description: '让文字更自然' }));
});

test('交给 Agent 排版：同一套萝卜排版规则和排版偏好，但直接改 article.md，不要求「只返回 Markdown」', async () => {
  const { buildAgentTypesetPrompt } = await import('../src/ai/formatter');
  const prompt = buildAgentTypesetPrompt(undefined, '小标题少一点');
  assert.match(prompt, /^给 article\.md 排版/);
  assert.match(prompt, /直接改 article\.md/);
  assert.match(prompt, /一、内容保真/);
  assert.match(prompt, /LongImageCard/);
  assert.doesNotMatch(prompt, /六、输出要求|只返回排版后的完整 Markdown/);
  assert.match(prompt, /小标题少一点/);
});
