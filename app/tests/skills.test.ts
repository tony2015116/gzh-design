import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildSkillSystemPrompt, parseFrontmatter, parseSkillMarkdown, splitOutputSegments, REFERENCE_CHAR_LIMIT } from '../src/skills/skillFormat';
import { readSkillZip } from '../src/skills/skillZip';
import { analyzeAiRewriteOutput } from '../src/ai/aiOutputCheck';
import { listSkills, importSkillFile, removeImportedSkill, saveSkillDraft, setImportedSkillOutput, getSkillSource, validateSkillDraft } from '../src/skills/registry';

// registry 在函数调用时才读写 localStorage，测试里用内存实现代替
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

/** 最小 zip 写入器：stored 或 deflate 条目 */
function makeZip(files: Array<{ name: string; text: string; deflate?: boolean }>): ArrayBuffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const raw = Buffer.from(file.text);
    const data = file.deflate ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(file.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(file.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...locals, ...centrals, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}

const SAMPLE = `---\nname: tone-check\ndescription: >\n  检查语气\n  是否得体\ndisplay_name: "语气检查"\n---\n\n# 说明\n逐段检查语气。`;

test('frontmatter: folded blocks, quotes and defaults', () => {
  const { data, body } = parseFrontmatter(SAMPLE);
  assert.equal(data.description, '检查语气 是否得体');
  assert.equal(body, '# 说明\n逐段检查语气。');
  const skill = parseSkillMarkdown(SAMPLE);
  assert.equal(skill.displayName, '语气检查');
  assert.equal(skill.output, 'panel');
  assert.equal(skill.outputDeclared, false);
  assert.throws(() => parseSkillMarkdown('# 没有 frontmatter'), /name/);
  assert.equal(parseSkillMarkdown('﻿---\r\nname: x\r\n---\r\nbody').name, 'x');
});

test('there are no built-in skills any more; the list starts empty', () => {
  store.clear();
  assert.deepEqual(listSkills(), []);
});

test('manually created skills are real SKILL.md files and can be edited', () => {
  store.clear();
  const created = saveSkillDraft({ displayName: '写 5 个标题', description: '按我的口吻写标题', output: 'panel', instructions: '根据文章写 5 个标题，每个不超过 24 字。' });
  assert.equal(created.custom, true);
  assert.equal(created.output, 'panel');
  const source = getSkillSource(created.id)!;
  const parsed = parseSkillMarkdown(source);
  assert.equal(parsed.displayName, '写 5 个标题');
  assert.equal(parsed.output, 'panel');
  assert.match(parsed.body, /不超过 24 字/);

  const edited = saveSkillDraft({ displayName: '写 3 个标题', description: '', output: 'rewrite', instructions: '改成只写 3 个标题，每个不超过 20 字。' }, created.id);
  assert.equal(edited.id, created.id);
  assert.equal(listSkills().length, 1);
  assert.equal(listSkills()[0].skill.displayName, '写 3 个标题');
  assert.equal(listSkills()[0].output, 'rewrite');
  assert.match(getSkillSource(created.id)!, /description: "写 3 个标题"/);
});

test('skill drafts are validated', () => {
  assert.match(validateSkillDraft({ displayName: '', description: '', output: 'panel', instructions: '写点什么写点什么写点什么' })!, /名称/);
  assert.match(validateSkillDraft({ displayName: '标题', description: '', output: 'panel', instructions: '太短' })!, /至少 10 个字/);
  assert.equal(validateSkillDraft({ displayName: '标题', description: '', output: 'panel', instructions: '根据文章写五个标题，每个不超过二十字' }), null);
});

test('the chosen type wins over what an imported file declares', async () => {
  store.clear();
  await importSkillFile(new File([SAMPLE.replace('name: tone-check', 'name: tone-check\ngzh_output: rewrite')], 'SKILL.md'));
  const [entry] = listSkills();
  assert.equal(entry.output, 'rewrite');
  setImportedSkillOutput(entry.id, 'panel');
  assert.equal(listSkills()[0].output, 'panel');
  assert.equal(listSkills()[0].custom, false);
});

test('system prompt carries the skill body, output rule and capped references', () => {
  const skill = parseSkillMarkdown(SAMPLE);
  const prompt = buildSkillSystemPrompt(skill, 'rewrite', [{ path: 'ref.md', text: 'x'.repeat(REFERENCE_CHAR_LIMIT + 500) }]);
  assert.match(prompt, /逐段检查语气/);
  assert.match(prompt, /只输出处理后的完整文章 Markdown/);
  assert.match(prompt, /----- ref\.md -----/);
  assert.ok(prompt.length < REFERENCE_CHAR_LIMIT + 3000);
});

test('generated output is split into markdown and code segments', () => {
  const segments = splitOutputSegments('## 标题\n1. 甲\n\n```\n<CoverCard title="x">\n导语\n</CoverCard>\n```\n\n## 摘要\n一段');
  assert.deepEqual(segments.map((segment) => segment.kind), ['markdown', 'code', 'markdown']);
  assert.equal(segments[1].text, '<CoverCard title="x">\n导语\n</CoverCard>');
});

test('zip import finds the shallowest SKILL.md and its text references', async () => {
  const zipped = await readSkillZip(makeZip([
    { name: 'my-skill/', text: '' },
    { name: 'my-skill/SKILL.md', text: SAMPLE, deflate: true },
    { name: 'my-skill/references/rules.md', text: '规则一', deflate: true },
    { name: 'my-skill/scripts/run.py', text: 'print(1)' },
    { name: '__MACOSX/my-skill/._SKILL.md', text: 'junk' },
    { name: 'my-skill/examples/nested/SKILL.md', text: '---\nname: other\n---\nx' },
  ]));
  assert.match(zipped.skillMarkdown, /name: tone-check/);
  assert.deepEqual(zipped.references.map((reference) => reference.path), ['examples/nested/SKILL.md', 'references/rules.md']);
  // 全部文件（含脚本）也读出来，给 Agent 用；__MACOSX 不算
  assert.deepEqual(zipped.files.map((file) => file.path).sort(), ['SKILL.md', 'examples/nested/SKILL.md', 'references/rules.md', 'scripts/run.py']);
  assert.equal(new TextDecoder().decode(zipped.files.find((file) => file.path === 'scripts/run.py')!.data), 'print(1)');
  await assert.rejects(readSkillZip(makeZip([{ name: 'readme.md', text: 'x' }])), /SKILL\.md/);
});

test('imported skills persist and replace same-name skills', async () => {
  store.clear();
  await importSkillFile(new File([SAMPLE], 'SKILL.md'));
  await importSkillFile(new File([SAMPLE.replace('逐段检查语气。', '新版说明。')], 'SKILL.md'));
  const imported = listSkills().filter((entry) => !entry.builtin);
  assert.equal(imported.length, 1);
  assert.match(imported[0].skill.body, /新版说明/);
  await assert.rejects(importSkillFile(new File(['x'], 'notes.pdf')), /SKILL\.md/);
  removeImportedSkill(imported[0].id);
  assert.equal(listSkills().filter((entry) => !entry.builtin).length, 0);
});

test('rewrite check does not flag a fully reworded article as truncated', () => {
  const original = '## 01 | 开头\n\n在当今快速发展的时代，排版至关重要。\n\n## 02 | 结尾\n\n总而言之，希望本文对你有所帮助。';
  const rewritten = '## 01 | 开头\n\n排版这件事，比多数人以为的重要。\n\n## 02 | 结尾\n\n就这些，下次见。';
  const ok = analyzeAiRewriteOutput(original, rewritten);
  assert.ok(!ok.warnings.some((warning) => warning.level === 'danger'), JSON.stringify(ok.warnings));
  const cut = analyzeAiRewriteOutput(original, '## 01 | 开头\n\n排版这件事，比多数人以为的重要。');
  assert.ok(cut.warnings.some((warning) => warning.level === 'danger' && /小标题 2 → 1/.test(warning.message)));
});
