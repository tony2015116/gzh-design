import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildSkillSystemPrompt, parseFrontmatter, parseSkillMarkdown, splitOutputSegments, REFERENCE_CHAR_LIMIT } from '../src/skills/skillFormat';
import { readSkillZip } from '../src/skills/skillZip';
import { analyzeAiRewriteOutput } from '../src/ai/aiOutputCheck';
import { listSkills, importSkillFile, removeImportedSkill, BUILTIN_SKILL_IDS } from '../src/skills/registry';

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

test('built-in skills parse from the shared skills/ folder', () => {
  const builtin = listSkills().filter((entry) => entry.builtin);
  assert.deepEqual(builtin.map((entry) => entry.id), Object.values(BUILTIN_SKILL_IDS));
  const byId = Object.fromEntries(builtin.map((entry) => [entry.id, entry]));
  assert.equal(byId[BUILTIN_SKILL_IDS.humanize].output, 'rewrite');
  assert.equal(byId[BUILTIN_SKILL_IDS.headline].output, 'panel');
  assert.equal(byId[BUILTIN_SKILL_IDS.digest].skill.displayName, '摘要与金句');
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
  await assert.rejects(readSkillZip(makeZip([{ name: 'readme.md', text: 'x' }])), /SKILL\.md/);
});

test('imported skills persist, replace same-name skills, and refuse built-in names', async () => {
  store.clear();
  await importSkillFile(new File([SAMPLE], 'SKILL.md'));
  await importSkillFile(new File([SAMPLE.replace('逐段检查语气。', '新版说明。')], 'SKILL.md'));
  const imported = listSkills().filter((entry) => !entry.builtin);
  assert.equal(imported.length, 1);
  assert.match(imported[0].skill.body, /新版说明/);
  await assert.rejects(importSkillFile(new File(['---\nname: gzh-humanize\n---\nx'], 'SKILL.md')), /内置/);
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
