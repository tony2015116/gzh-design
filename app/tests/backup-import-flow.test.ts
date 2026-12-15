/**
 * 导入的整个流程（留底 → 图片 → 文章 → Skill → 设置 → 对账 → 撤销），跑在模拟的桌面端上：
 * 两个工作区文件夹（FakeDisk）、按当前工作区分开的 images/、Skill 文件夹、留底文件夹。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDisk } from './fakeWorkspace';
import { buildBackup, parseBackup } from '../src/features/backup/backup';
import { applyImport, previewImport, restoreSnapshot } from '../src/features/backup/backupService';
import { addedByImport } from '../src/features/backup/snapshots';
import { getWorkspace, openWorkspace, setWorkspaceForTest } from '../src/features/workspace/workspaceLibrary';
import { createArticle, type Article } from '../src/features/library/libraryModel';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data });
const fail = <T,>(error: string): Promise<Result<T>> => Promise.resolve({ ok: false, error });
const bytes = (text: string) => new TextEncoder().encode(text);
const b64 = (text: string) => Buffer.from(text).toString('base64');

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
  };
}

/** 模拟的桌面端 */
function desktop() {
  const disks: Record<string, FakeDisk> = { '/ws': new FakeDisk(), '/new': new FakeDisk() };
  const state = { pointer: '/ws', pick: '/new' as string | null };
  const raw = Object.fromEntries(Object.entries(disks).map(([dir, disk]) => [dir, disk.bridge() as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>]));
  const workspace = new Proxy({}, {
    get: (_target, method: string) => (...args: unknown[]) => {
      if (method === 'recall') return ok(state.pointer);
      if (method === 'pick') return ok(state.pick);
      const dir = args[0] as string;
      if (!raw[dir]) return fail('找不到文件夹');
      if (method === 'open') state.pointer = dir;
      if (method === 'watch') return ok(undefined);
      return raw[dir][method](...args);
    },
  });
  // images/ 跟着当前工作区走（和 images.rs 一样）；重名自动加序号
  const images: Record<string, Map<string, Uint8Array>> = { '/ws': new Map(), '/new': new Map() };
  const here = () => images[state.pointer];
  const imageBridge = {
    list: () => ok([...here().keys()]),
    read: (name: string) => (here().has(name) ? ok({ bytes: here().get(name)!, mime: 'image/png' }) : fail('No such file or directory (os error 2)')),
    write: (name: string, data: Uint8Array) => {
      let final = name;
      const dot = name.lastIndexOf('.');
      for (let i = 2; [...here().keys()].some((k) => k.toLowerCase() === final.toLowerCase()); i++) final = `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
      here().set(final, data);
      return ok(final);
    },
    info: () => ok({}), chooseDir: () => ok(null), resetDir: () => ok({}), openDir: () => ok(undefined),
  };
  const skillFiles = new Map<string, Array<{ path: string; data: number[] }>>();
  const brokenSkills = new Set<string>();
  const skills = {
    putFiles: (id: string, files: Array<{ path: string; data: number[] }>) => (brokenSkills.has(id) ? fail('No space left on device (os error 28)') : (skillFiles.set(id, files), ok(undefined))),
    getFiles: (id: string) => ok(skillFiles.get(id) ?? []),
    removeFiles: (id: string) => { skillFiles.delete(id); return ok(undefined); },
  };
  const snapshotFiles = new Map<string, string>();
  const snapshotState = { broken: false };
  const snapshots = {
    save: (name: string, json: string) => (snapshotState.broken ? fail('Permission denied (os error 13)') : (snapshotFiles.set(name, json), ok(undefined))),
    list: () => ok([...snapshotFiles.keys()].sort().reverse().map((name) => ({ name, bytes: snapshotFiles.get(name)!.length }))),
    read: (name: string) => (snapshotFiles.has(name) ? ok(snapshotFiles.get(name)!) : fail('没有')),
    openDir: () => ok(undefined),
  };
  const storage = memoryStorage();
  Object.assign(globalThis, {
    window: { gzhDesktop: { workspace, images: imageBridge, skills, snapshots }, addEventListener: () => {}, removeEventListener: () => {} },
    localStorage: storage,
  });
  return { disks, state, images, skillFiles, brokenSkills, snapshotFiles, snapshotState, storage };
}

const titled = (markdown: string, updatedAt = 10): Article => ({ ...createArticle(markdown), updatedAt });

async function setup() {
  const env = desktop();
  setWorkspaceForTest(null);
  await openWorkspace('/ws');
  // 本机：一篇用了「河边-1.png」的文章、一张「同.png」、一个 Skill
  const local = titled('# 本机的\n\n![](images/河边-1.png)');
  await getWorkspace()!.putArticle(local);
  env.images['/ws'].set('河边-1.png', bytes('本机的图'));
  env.images['/ws'].set('同.png', bytes('一样的图'));
  env.storage.setItem('theme', '本机的主题');
  env.storage.setItem('luobo_imported_skills_v1', JSON.stringify([{ id: 'sk-local', name: '本机 Skill' }]));
  env.skillFiles.set('sk-local', [{ path: 'SKILL.md', data: Array.from(bytes('local')) }]);
  // 另一台电脑的备份：同名但不同内容的图、一样的图、新图；两个 Skill，其中一个会写失败
  const fromOther = titled('# 另一台的\n\n![](images/河边-1.png)\n\n![](images/同.png)\n\n<img src="images/新.png">');
  const backup = parseBackup(JSON.stringify(buildBackup({
    articles: [fromOther],
    versions: [],
    storage: { theme: '备份的主题', luobo_imported_skills_v1: JSON.stringify([{ id: 'sk-new', name: '新 Skill' }, { id: 'sk-bad', name: '坏 Skill' }]) },
    images: { '河边-1.png': b64('另一台的图'), '同.png': b64('一样的图'), '新.png': b64('新图') },
    skillFiles: { 'sk-new': { 'SKILL.md': b64('new') }, 'sk-bad': { 'SKILL.md': b64('bad') } },
  }, { includeSecrets: false })));
  env.brokenSkills.add('sk-bad');
  return { env, local, fromOther, backup };
}

test('合并导入：先留底；同名不同内容的图换名字、正文跟着改；失败的 Skill 写进报告；对账', async () => {
  const { env, local, fromOther, backup } = await setup();
  const plan = await previewImport(backup, 'merge');
  assert.deepEqual(plan.imagePlan, { add: ['新.png'], same: ['同.png'], rename: { '河边-1.png': '河边-1-2.png' } });

  const report = await applyImport(plan);
  assert.ok(env.snapshotFiles.has(report.snapshot), '导入前留了底');
  const snap = parseBackup(env.snapshotFiles.get(report.snapshot)!);
  assert.equal(snap.storage.theme, '本机的主题');
  assert.equal(snap.snapshot?.workspaceDir, '/ws');

  assert.equal(new TextDecoder().decode(env.images['/ws'].get('河边-1.png')), '本机的图', '本机那张没被覆盖');
  assert.equal(new TextDecoder().decode(env.images['/ws'].get('河边-1-2.png')), '另一台的图');
  assert.deepEqual(report.images.renamed, [{ from: '河边-1.png', to: '河边-1-2.png' }]);
  assert.equal(report.images.same, 1);
  assert.equal(report.images.written, 2);

  const imported = (await getWorkspace()!.getArticle(fromOther.id))!;
  assert.match(imported.markdown, /images\/河边-1-2\.png/);
  assert.match(imported.markdown, /images\/同\.png/);
  assert.match((await getWorkspace()!.getArticle(local.id))!.markdown, /images\/河边-1\.png\)/, '本机文章的引用不动');

  assert.deepEqual(report.skills.failed, [{ name: '坏 Skill', reason: '磁盘空间不够' }]);
  assert.equal(report.skills.written, 1);
  assert.deepEqual(report.check, { expected: { articles: 1, images: 3, skills: 2 }, actual: { articles: 1, images: 3, skills: 1 } });
  assert.equal(env.storage.getItem('theme'), '备份的主题');
  assert.deepEqual(addedByImport(report.snapshot), [fromOther.id]);

  // 撤销：导入新增的文章移到回收站，设置、Skill 换回去
  const restored = await restoreSnapshot(report.snapshot);
  assert.deepEqual(restored.failed, []);
  assert.equal(await getWorkspace()!.getArticle(fromOther.id), undefined);
  assert.ok(env.disks['/ws'].trashed.length === 1, '是移到回收站，不是直接删');
  assert.ok(await getWorkspace()!.getArticle(local.id), '原有的文章还在');
  assert.equal(env.storage.getItem('theme'), '本机的主题');
  assert.ok(env.skillFiles.has('sk-local'));
  assert.ok(!env.skillFiles.has('sk-new'), '导入带来的 Skill 文件夹删掉了');
});

test('恢复到新的空文件夹：原来的文件夹一个文件都不动；撤销就是切回原来的文件夹', async () => {
  const { env, local, fromOther, backup } = await setup();
  const before = JSON.stringify([...env.disks['/ws'].files]);
  const plan = await previewImport(backup, 'newFolder');
  assert.deepEqual(plan.imagePlan?.rename, {}, '新文件夹的 images/ 是空的，不用改名');
  const report = await applyImport(plan, { newFolder: '/new' });
  assert.equal(report.newFolder, '/new');
  assert.equal(env.state.pointer, '/new');
  assert.equal(JSON.stringify([...env.disks['/ws'].files]), before, '原来的文件夹没动');
  assert.ok([...env.disks['/new'].files.keys()].some((path) => path.endsWith('.md')));
  assert.equal(new TextDecoder().decode(env.images['/new'].get('河边-1.png')), '另一台的图');
  assert.ok(await getWorkspace()!.getArticle(fromOther.id));
  assert.equal(await getWorkspace()!.getArticle(local.id), undefined);

  const restored = await restoreSnapshot(report.snapshot);
  assert.equal(restored.switchedBack, '/ws');
  assert.equal(env.state.pointer, '/ws', '下次启动打开原来的文件夹');
  assert.equal(env.storage.getItem('theme'), '本机的主题');
});

test('留底没存成就不导入，什么都不写', async () => {
  const { env, fromOther, backup } = await setup();
  env.snapshotState.broken = true;
  const plan = await previewImport(backup, 'merge');
  await assert.rejects(applyImport(plan), /留底没存成（没有权限读写），为了安全，这次没有导入/);
  assert.equal(await getWorkspace()!.getArticle(fromOther.id), undefined);
  assert.equal(env.storage.getItem('theme'), '本机的主题');
  assert.ok(!env.images['/ws'].has('新.png'));
});

test('换到新文件夹后，「上次打开的文章」指向新文件夹里真有的一篇，不会把旧草稿存成新文章', async () => {
  const { env, fromOther, backup } = await setup();
  env.storage.setItem('gzh_current_article', 'id-only-in-old-folder');
  env.storage.setItem('gzh_editor_draft', '# 旧文件夹里那篇的草稿');
  const listeners: Array<() => void> = [];
  (globalThis as unknown as { window: { addEventListener: (type: string, fn: () => void) => void } }).window.addEventListener = (_type, fn) => { listeners.push(fn); };
  await applyImport(await previewImport(backup, 'newFolder'), { newFolder: '/new' });
  assert.equal(env.storage.getItem('gzh_current_article'), fromOther.id);
  // 页面刷新前工作台会把编辑器里的旧正文存回草稿；导入装的监听器更晚，把它改回来
  env.storage.setItem('gzh_editor_draft', '# 旧文件夹里那篇的草稿');
  listeners.forEach((fn) => fn());
  assert.equal(env.storage.getItem('gzh_editor_draft'), fromOther.markdown);
});
