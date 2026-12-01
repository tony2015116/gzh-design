import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROFILE, buildLearnSystemPrompt, buildLearnUserContent, collectEditEvidence, loadProfile,
  parseLearnResult, profilePromptSection, profileRules, restoreProfileVersion, saveProfileContent,
} from '../src/profile/writerProfile';
import { buildSkillSystemPrompt, parseSkillMarkdown } from '../src/skills/skillFormat';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

const AI = ['## 01 | 开头', '', '在当今时代，排版能够全方位赋能内容传播。', '', '这一点至关重要，值得我们深入思考。', '', '## 02 | 方法', '', '首先，要把段落拆短。', '', '其次，要控制加粗的数量。'].join('\n');

test('edit evidence: real rewrites are collected, typo-level and whole-article changes are not', () => {
  const edited = AI.replace('在当今时代，排版能够全方位赋能内容传播。', '排版这件事，直接决定读者会不会读下去。')
    .replace('这一点至关重要，值得我们深入思考。', '别小看它。');
  const evidence = collectEditEvidence(AI, edited);
  assert.ok(evidence);
  assert.equal(evidence.pairs.length, 2);
  assert.match(evidence.pairs[0].before, /赋能/);
  assert.match(evidence.pairs[0].after, /直接决定读者/);

  assert.equal(collectEditEvidence(AI, AI), null, 'no edits');
  assert.equal(collectEditEvidence(AI, AI.replace('其次，要控制加粗的数量。', '其次，要控制加粗的数量')), null, 'punctuation only');
  assert.equal(collectEditEvidence(AI, AI.replace('首先，要把段落拆短。', '首先，得把段落拆短。')), null, 'one-character typo fix');
  const otherArticle = ['# 完全不同的文章', '', '今天聊聊咖啡。', '', '咖啡豆有很多种。', '', '我最喜欢的是手冲。', '', '下次再聊。'].join('\n');
  assert.equal(collectEditEvidence(AI, otherArticle), null, 'a different article is not an edit');
});

test('learn result parsing is defensive', () => {
  const ok = parseLearnResult('好的：\n{"changed": true, "learned": ["新增：不用“赋能”"], "profile": "# 写作档案\\n\\n## 不要这样写\\n- 不用“赋能”"}');
  assert.equal(ok.changed, true);
  assert.deepEqual(ok.learned, ['新增：不用“赋能”']);
  assert.equal(parseLearnResult('{"changed": false, "learned": [], "profile": ""}').changed, false);
  assert.equal(parseLearnResult('not json').changed, false);
  assert.equal(parseLearnResult('{"changed": true, "profile": "随便一段话"}').changed, false, 'profile must be a markdown document');
  assert.equal(parseLearnResult(`{"changed": true, "profile": "# x\\n${'- 很长\\n'.repeat(2000)}"}`).changed, false, 'runaway profile rejected');
});

test('empty profile is not injected; rules are, into skills and the learner prompt', () => {
  assert.equal(profilePromptSection(DEFAULT_PROFILE), '');
  const profile = DEFAULT_PROFILE.replace('## 不要这样写\n', '## 不要这样写\n- 不用“赋能”“助力”\n');
  assert.deepEqual(profileRules(profile), ['- 不用“赋能”“助力”']);
  const section = profilePromptSection(profile);
  assert.match(section, /写作档案/);
  const skill = parseSkillMarkdown('---\nname: x\n---\n说明');
  assert.match(buildSkillSystemPrompt(skill, 'rewrite', [], section), /不用“赋能”“助力”/);
  assert.match(buildLearnSystemPrompt(), /只记有证据支持的/);
  assert.match(buildLearnUserContent(profile, { statement: '标题别用问句' }), /作者明确说的要求\n标题别用问句/);
});

test('profile history keeps previous versions and can restore them', () => {
  store.clear();
  saveProfileContent(DEFAULT_PROFILE.replace('## 关于我\n', '## 关于我\n- 写职场成长\n'), '手动编辑');
  saveProfileContent(DEFAULT_PROFILE.replace('## 关于我\n', '## 关于我\n- 写职场成长\n- 读者是新人管理者\n'), '你告诉它的偏好');
  let state = loadProfile();
  assert.equal(profileRules(state.content).length, 2);
  assert.equal(state.history.length, 2);
  state = restoreProfileVersion(0);
  assert.equal(profileRules(state.content).length, 1);
  assert.equal(state.history[0].reason, '恢复历史版本');
});
