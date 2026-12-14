import test from 'node:test';
import assert from 'node:assert/strict';
import { backupFileName, buildBackup, mergeById, parseBackup, planImport, stripSecrets } from '../src/features/backup/backup';
import type { Article, ArticleVersion } from '../src/features/library/libraryModel';

const article = (id: string, updatedAt: number, markdown = `# ${id}`) => ({ id, title: id, markdown, createdAt: 1, updatedAt } as unknown as Article);
const version = (id: string, articleId: string) => ({ id, articleId, markdown: 'x', savedAt: 1 } as unknown as ArticleVersion);

const STORAGE = {
  openai_api_key: 'sk-secret',
  openai_model: 'gpt-x',
  picgo_upload_config: JSON.stringify({ url: 'http://127.0.0.1:36677/upload', key: 'picgo-secret' }),
  gzh_editor_draft: '# 草稿',
};

test('secrets are left out unless asked for', () => {
  const stripped = stripSecrets(STORAGE);
  assert.equal(stripped.openai_api_key, undefined);
  assert.equal(JSON.parse(stripped.picgo_upload_config).key, '');
  assert.equal(JSON.parse(stripped.picgo_upload_config).url, 'http://127.0.0.1:36677/upload');
  assert.equal(stripped.openai_model, 'gpt-x');

  const plain = buildBackup({ articles: [], versions: [], storage: STORAGE }, { includeSecrets: false });
  assert.equal(plain.includesSecrets, false);
  assert.ok(!JSON.stringify(plain).includes('secret'));
  const full = buildBackup({ articles: [], versions: [], storage: STORAGE }, { includeSecrets: true });
  assert.equal(full.storage.openai_api_key, 'sk-secret');
});

test('a backup survives a round trip and bad files are rejected with reasons', () => {
  const backup = buildBackup({ articles: [article('a', 5)], versions: [version('v1', 'a')], storage: STORAGE }, { includeSecrets: false, now: new Date('2026-12-07T08:00:00Z') });
  const parsed = parseBackup(JSON.stringify(backup));
  assert.deepEqual(parsed, backup);
  assert.throws(() => parseBackup('not json'), /不是有效的 JSON/);
  assert.throws(() => parseBackup('{"format":"other"}'), /不是萝卜的备份文件/);
  assert.throws(() => parseBackup(JSON.stringify({ ...backup, version: 99 })), /升级到最新版/);
  // 坏掉的条目被丢掉，不影响其余
  const messy = parseBackup(JSON.stringify({ ...backup, articles: [article('ok', 1), { id: 3 }], storage: { a: 'x', b: 2 } }));
  assert.deepEqual(messy.articles.map((item) => item.id), ['ok']);
  assert.deepEqual(messy.storage, { a: 'x' });
});

test('merge keeps the newer copy of each article and keeps local-only ones', () => {
  const backup = buildBackup({ articles: [article('a', 10), article('b', 1), article('new', 3)], versions: [], storage: {} }, { includeSecrets: false });
  const plan = planImport(backup, { articles: [article('a', 5), article('b', 9), article('mine', 2)], storage: {} }, 'merge');
  assert.deepEqual(plan.articles.map((item) => item.id), ['a', 'new']);
  assert.deepEqual(plan.summary, { added: 1, updated: 1, keptLocal: 1, settings: 0, images: 0, skills: 0 });
  assert.equal(plan.clearLibrary, false);
});

test('replace clears the library and takes everything from the backup', () => {
  const backup = buildBackup({ articles: [article('a', 1), article('b', 1)], versions: [version('v', 'a')], storage: {} }, { includeSecrets: false });
  const plan = planImport(backup, { articles: [article('a', 99)], storage: {} }, 'replace');
  assert.equal(plan.clearLibrary, true);
  assert.deepEqual(plan.articles.map((item) => item.id), ['a', 'b']);
  assert.equal(plan.summary.added, 2);
  assert.equal(plan.versions.length, 1);
});

test('settings: backup wins, lists merge by id, local secrets survive a secret-free backup', () => {
  const backup = buildBackup({
    articles: [], versions: [],
    storage: {
      openai_model: 'new-model',
      picgo_upload_config: JSON.stringify({ url: 'http://127.0.0.1:40000/upload', key: 'x' }),
      wechat_custom_style_schemes_v1: JSON.stringify([{ id: 's1', name: '备份版' }, { id: 's2', name: '新方案' }]),
    },
  }, { includeSecrets: false });
  const local = {
    articles: [],
    storage: {
      openai_api_key: 'sk-local',
      picgo_upload_config: JSON.stringify({ url: 'old', key: 'local-key' }),
      wechat_custom_style_schemes_v1: JSON.stringify([{ id: 's1', name: '本机版' }, { id: 's0', name: '本机独有' }]),
    },
  };
  const plan = planImport(backup, local, 'merge');
  assert.equal(plan.storage.openai_model, 'new-model');
  assert.equal(plan.storage.openai_api_key, undefined, '备份里没有的键不动，本机的密钥保留');
  assert.deepEqual(JSON.parse(plan.storage.picgo_upload_config), { url: 'http://127.0.0.1:40000/upload', key: 'local-key' });
  assert.deepEqual(JSON.parse(plan.storage.wechat_custom_style_schemes_v1).map((s: { name: string }) => s.name), ['备份版', '本机独有', '新方案']);
  const replaced = planImport(backup, local, 'replace');
  assert.deepEqual(JSON.parse(replaced.storage.wechat_custom_style_schemes_v1).map((s: { id: string }) => s.id), ['s1', 's2']);
});

test('helpers', () => {
  assert.equal(mergeById('not json', '[1]'), '[1]');
  assert.equal(backupFileName(new Date(2026, 11, 7, 9, 5)), '萝卜排版备份-20261207-0905.json');
});

test('切到 Magpie 前保存的接口密钥：不勾「带密钥」时清空，导入时保留本机已有的', () => {
  const storage = { luobo_own_api_before_magpie: JSON.stringify({ apiKey: 'sk-secret', baseUrl: 'https://api.x.com/v1', model: 'm', imageModel: '' }) };
  const stripped = stripSecrets(storage);
  assert.equal(JSON.parse(stripped.luobo_own_api_before_magpie).apiKey, '');
  assert.equal(JSON.parse(stripped.luobo_own_api_before_magpie).baseUrl, 'https://api.x.com/v1');
  const backup = buildBackup({ articles: [], versions: [], storage }, { includeSecrets: false });
  assert.ok(!JSON.stringify(backup).includes('sk-secret'));
  const plan = planImport(backup, { articles: [], storage: { luobo_own_api_before_magpie: JSON.stringify({ apiKey: 'sk-local', baseUrl: 'old' }) } }, 'merge');
  assert.equal(JSON.parse(plan.storage.luobo_own_api_before_magpie).apiKey, 'sk-local');
});

test('Skill 的完整文件夹进备份、读回来；不安全的路径被丢掉', () => {
  const skillFiles = { 'imported:demo': { 'SKILL.md': btoa('# demo'), 'scripts/run.py': btoa('print(1)') } };
  const backup = buildBackup({ articles: [], versions: [], storage: {}, skillFiles }, { includeSecrets: false });
  const text = JSON.stringify({ ...backup, skillFiles: { ...skillFiles, evil: { '../../etc/passwd': btoa('x'), '/abs': btoa('x'), 'ok.txt': 'not base64!' } } });
  const parsed = parseBackup(text);
  assert.deepEqual(Object.keys(parsed.skillFiles ?? {}), ['imported:demo']);
  assert.deepEqual(Object.keys(parsed.skillFiles!['imported:demo']), ['SKILL.md', 'scripts/run.py']);
  const plan = planImport(parsed, { articles: [], storage: {} }, 'merge');
  assert.equal(plan.summary.skills, 1);
  assert.equal(atob(plan.skillFiles['imported:demo']['scripts/run.py']), 'print(1)');
  // 没带 Skill 文件夹的旧备份照样能读
  assert.equal(parseBackup(JSON.stringify(buildBackup({ articles: [], versions: [], storage: {} }, { includeSecrets: false }))).skillFiles, undefined);
});
