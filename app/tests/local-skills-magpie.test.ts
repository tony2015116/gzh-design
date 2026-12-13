import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMagpieModels, isMagpieBase, MAGPIE_BASE_URL, parseMagpieModels } from '../src/ai/magpie';
import { folderName, importLocalSkills, isLocalOrigin, localOrigin, parseLocalSkills, updateLocalSkill, type LocalSkillBridge, type RawLocalSkill } from '../src/skills/localSkill';
import { listSkills } from '../src/skills/registry';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

/* ---------------- Magpie ---------------- */

test('Magpie: recognises its gateway address and lists models with routing groups first', () => {
  assert.ok(isMagpieBase('http://127.0.0.1:3425/v1'));
  assert.ok(isMagpieBase('http://localhost:3425/'));
  assert.ok(!isMagpieBase('https://api.openai.com/v1'));
  assert.deepEqual(parseMagpieModels({ data: [{ id: 'moonshot/kimi-k2.5' }, { id: 'group/opus-anywhere' }, { id: 'deepseek/deepseek-v4-pro' }, { id: 'moonshot/kimi-k2.5' }, { nope: 1 }] }).map((m) => m.id),
    ['group/opus-anywhere', 'deepseek/deepseek-v4-pro', 'moonshot/kimi-k2.5']);
  assert.deepEqual(parseMagpieModels(['a/b']), [{ id: 'a/b', group: false }]);
  assert.deepEqual(parseMagpieModels(null), []);
});

test('Magpie: asks the gateway with the magpie key; explains when it is not running', async () => {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const models = await fetchMagpieModels(async (url, init) => {
    calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
    return Response.json({ data: [{ id: 'deepseek/deepseek-v4-pro' }] });
  });
  assert.deepEqual(calls, [{ url: `${MAGPIE_BASE_URL}/models`, auth: 'Bearer magpie' }]);
  assert.equal(models[0].id, 'deepseek/deepseek-v4-pro');
  await assert.rejects(fetchMagpieModels(async () => { throw new TypeError('refused'); }), /先打开 Magpie/);
  await assert.rejects(fetchMagpieModels(async () => Response.json({ data: [] })), /还没有可用的模型/);
  await assert.rejects(fetchMagpieModels(async () => new Response('x', { status: 500 })), /HTTP 500/);
});

/* ---------------- 从本机导入 Skill ---------------- */

const md = (name: string, body = '写一个标题。') => `---\nname: ${name}\ndescription: ${name} 的简介\n---\n\n${body}\n`;
const raw = (dir: string, name: string, extra: Partial<RawLocalSkill> = {}): RawLocalSkill =>
  ({ dir, root: 'C:/Users/t/.agents/skills', source: md(name), references: [], hasScripts: false, ...extra });

test('local skills: bad SKILL.md skipped, duplicates across folders kept once, non-text references dropped', () => {
  const parsed = parseLocalSkills([
    raw('C:/Users/t/.agents/skills/wechat-title-generator', 'wechat-title-generator', { references: [{ path: 'references/examples.md', text: '例子' }, { path: 'data.json', text: '{}' }] }),
    raw('C:/Users/t/.claude/skills/wechat-title-generator', 'wechat-title-generator'),
    raw('C:/Users/t/.agents/skills/mp-draft-push', 'mp-draft-push', { hasScripts: true }),
    { ...raw('C:/Users/t/.agents/skills/broken', 'x'), source: '没有 frontmatter' },
  ]);
  assert.deepEqual(parsed.map((item) => item.skill.name), ['mp-draft-push', 'wechat-title-generator']);
  assert.deepEqual(parsed[1].references.map((ref) => ref.path), ['references/examples.md']);
  assert.ok(parsed[0].hasScripts);
  assert.equal(folderName('C:\\Users\\t\\.agents\\skills\\humanizer'), 'humanizer');
});

test('local skills: imported with their folder as origin, and update re-reads that folder', async () => {
  store.clear();
  const dir = 'C:/Users/t/.agents/skills/humanizer';
  const [item] = parseLocalSkills([raw(dir, 'humanizer', { references: [{ path: 'rules.md', text: '规则一' }] })]);
  const [entry] = await importLocalSkills([item], null);
  assert.equal(entry.origin, localOrigin(dir));
  assert.ok(isLocalOrigin(entry.origin));
  assert.equal(entry.references[0].text, '规则一');

  const scanned: string[][] = [];
  const bridge: LocalSkillBridge = {
    defaultDirs: async () => ({ ok: true, data: [] }),
    pickDir: async () => ({ ok: true, data: null }),
    scan: async (dirs) => { scanned.push(dirs); return { ok: true, data: [raw(dir, 'humanizer', { source: md('humanizer', '新版说明。'), references: [{ path: 'rules.md', text: '规则二' }] })] }; },
  };
  const updated = await updateLocalSkill(entry, bridge);
  assert.deepEqual(scanned, [[dir]]);
  assert.match(updated.skill.body, /新版说明/);
  assert.equal(updated.references[0].text, '规则二');
  assert.equal(listSkills().filter((skill) => skill.skill.name === 'humanizer').length, 1, '更新不会多出一份');

  await assert.rejects(updateLocalSkill({ ...entry, origin: 'https://github.com/a/b' }, bridge), /不是从本机导入的/);
  const empty: LocalSkillBridge = { ...bridge, scan: async () => ({ ok: true, data: [] }) };
  await assert.rejects(updateLocalSkill(entry, empty), /找不到这个 Skill/);
});

test('Magpie: remembers your own API before switching and the last model list', async () => {
  const { rememberOwnApi, loadOwnApi, cacheMagpieModels, loadCachedMagpieModels, apiHost } = await import('../src/ai/magpie');
  store.clear();
  rememberOwnApi({ apiKey: 'sk-own', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', imageModel: 'gpt-image-2' });
  // 已经是 Magpie、或者什么都没填时不覆盖
  rememberOwnApi({ apiKey: 'magpie', baseUrl: 'http://127.0.0.1:3425/v1', model: 'group/x', imageModel: '' });
  rememberOwnApi({ apiKey: '', baseUrl: '', model: '', imageModel: '' });
  assert.deepEqual(loadOwnApi(), { apiKey: 'sk-own', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', imageModel: 'gpt-image-2' });
  assert.equal(apiHost('https://api.deepseek.com/v1'), 'api.deepseek.com');

  assert.deepEqual(loadCachedMagpieModels(), []);
  cacheMagpieModels([{ id: 'minimax-cn/MiniMax-M4', group: false }, { id: 'group/fast', group: true }]);
  cacheMagpieModels([]);
  assert.deepEqual(loadCachedMagpieModels().map((m) => m.id), ['group/fast', 'minimax-cn/MiniMax-M4']);
});

test('local skills: the whole folder (with scripts) is saved for the Agent', async () => {
  store.clear();
  const dir = 'C:/Users/t/.config/magpie/library/skills/mp-draft-push';
  const [item] = parseLocalSkills([raw(dir, 'mp-draft-push', { hasScripts: true })]);
  const copied: Array<[string, string]> = [];
  const bridge: LocalSkillBridge = {
    defaultDirs: async () => ({ ok: true, data: [] }),
    pickDir: async () => ({ ok: true, data: null }),
    scan: async () => ({ ok: true, data: [] }),
    filesFromDir: async (id, src) => { copied.push([id, src]); return { ok: true, data: undefined }; },
  };
  const [entry] = await importLocalSkills([item], bridge);
  assert.deepEqual(copied, [[entry.id, dir]]);
});

test('Agent 改完的检查：删减只提醒不标红；清空才标红', async () => {
  const { analyzeAgentEdit } = await import('../src/ai/aiOutputCheck');
  const before = '# 标题\n\n## 一\n\n很长的一段正文，很长的一段正文，很长的一段正文。\n\n## 二\n\n![图](https://x/a.png)\n';
  const trimmed = analyzeAgentEdit(before, '# 标题\n\n短。\n');
  assert.ok(trimmed.warnings.length >= 1);
  assert.ok(trimmed.warnings.every((warning) => warning.level === 'warning'));
  assert.equal(trimmed.cleaned, '# 标题\n\n短。\n', '结果就是文件本身');
  assert.equal(analyzeAgentEdit(before, '  ').warnings[0].level, 'danger');
  assert.deepEqual(analyzeAgentEdit(before, before.replace('很长', '更长')).warnings, []);
});
