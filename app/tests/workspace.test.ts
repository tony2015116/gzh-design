import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeDisk } from './fakeWorkspace';
import { WorkspaceConflict, WorkspaceLibrary } from '../src/features/workspace/workspaceLibrary';
import { fileNameFor, folderPaths, parseState, reconcile, remapPath } from '../src/features/workspace/workspaceModel';
import { createArticle, type Article } from '../src/features/library/libraryModel';

async function openLibrary(disk: FakeDisk) {
  const library = new WorkspaceLibrary(disk.bridge());
  await library.open('/ws');
  return library;
}

/* ---------------- 纯函数 ---------------- */

test('file names come from titles and stay legal on Windows', () => {
  assert.equal(fileNameFor('捷报频传！贵港小学'), '捷报频传！贵港小学');
  assert.equal(fileNameFor('a/b:c*d?"e"<f>|g'), 'a b c d e f g');
  assert.equal(fileNameFor('  ...隐藏  '), '隐藏');
  assert.equal(fileNameFor('结尾的点...'), '结尾的点');
  assert.equal(fileNameFor('CON'), '未命名文章');
  assert.equal(fileNameFor('///'), '未命名文章');
  assert.equal(fileNameFor('长'.repeat(80)).length, 60);
});

test('paths under a renamed folder follow it', () => {
  assert.equal(remapPath('系列/a.md', '系列', '专栏'), '专栏/a.md');
  assert.equal(remapPath('系列', '系列', '专栏'), '专栏');
  assert.equal(remapPath('系列二/a.md', '系列', '专栏'), '系列二/a.md');
});

test('files map to stable ids; new files get one; vanished files are dropped', () => {
  const state = parseState(JSON.stringify({ version: 1, articles: { 'a-1': { path: '旧.md', meta: { author: '我' }, titleLocked: false, createdAt: 5 }, 'a-gone': { path: '没了.md', meta: {}, createdAt: 1 } } }));
  let n = 0;
  const result = reconcile({ files: [{ path: '旧.md', content: '# 旧', updatedAt: 10 }, { path: '系列/新.md', content: 'x', updatedAt: 20 }], dirs: ['系列'] }, state, () => `a-new${++n}`);
  assert.deepEqual(result.articles.map((a) => [a.id, a.title, a.folderId, a.titleLocked]), [['a-1', '旧', undefined, false], ['a-new1', '新', '系列', true]]);
  assert.equal(result.articles[0].meta.author, '我');
  assert.ok(result.changed);
  assert.ok(!('a-gone' in result.state.articles));
  assert.deepEqual(result.folders, [{ id: '系列', name: '系列', createdAt: 0 }]);
  assert.equal(parseState('not json').version, 1);
});

test('old folder lists become paths; same-name siblings get numbered', () => {
  const paths = folderPaths([
    { id: 'f1', name: '系列', createdAt: 0 },
    { id: 'f2', name: '第一季', parentId: 'f1', createdAt: 0 },
    { id: 'f3', name: '系列', createdAt: 0 },
    { id: 'f4', name: 'a/b', createdAt: 0 },
    { id: 'f5', name: '循环', parentId: 'f6', createdAt: 0 },
    { id: 'f6', name: '回来', parentId: 'f5', createdAt: 0 },
  ]);
  assert.equal(paths.get('f1'), '系列');
  assert.equal(paths.get('f2'), '系列/第一季');
  assert.equal(paths.get('f3'), '系列 2');
  assert.equal(paths.get('f4'), 'a b');
  assert.ok(paths.get('f5') && paths.get('f6'), '循环引用也能落地');
});

/* ---------------- 工作区文章库 ---------------- */

test('creating, editing, renaming and moving articles lands on disk', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const article: Article = createArticle('# 第一篇\n\n正文');
  await library.putArticle(article);
  assert.ok(disk.files.has('第一篇.md'));
  assert.equal((await library.getArticle(article.id))?.title, '第一篇');

  // 同名的第二篇加序号
  const second = createArticle('# 第一篇\n');
  await library.putArticle(second);
  assert.ok(disk.files.has('第一篇 2.md'));
  assert.equal((await library.getArticle(second.id))?.title, '第一篇 2');

  // 改正文
  const current = (await library.getArticle(article.id))!;
  await library.putArticle({ ...current, markdown: '# 第一篇\n\n改过' });
  assert.equal(disk.files.get('第一篇.md')?.content, '# 第一篇\n\n改过');

  // 自动标题：没锁的文章跟着标题改文件名
  await library.putArticle({ ...(await library.getArticle(article.id))!, title: '新标题', markdown: '# 新标题\n' });
  assert.ok(disk.files.has('新标题.md') && !disk.files.has('第一篇.md'));

  // 挪进文件夹
  const folder = await library.createFolder(undefined, '系列');
  await library.putArticle({ ...(await library.getArticle(article.id))!, folderId: folder.id });
  assert.ok(disk.files.has('系列/新标题.md'));
  assert.equal(library.pathOf(article.id), '系列/新标题.md');

  // 推送信息记在应用数据目录，跟着 id 走
  await library.putArticle({ ...(await library.getArticle(article.id))!, meta: { author: '萝卜' } });
  assert.equal(JSON.parse(disk.data.get('state')!).articles[article.id].meta.author, '萝卜');
  assert.equal(JSON.parse(disk.data.get('state')!).articles[article.id].path, '系列/新标题.md');
});

test('renaming onto an existing name picks the next free one', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const a = createArticle('# 甲\n');
  const b = createArticle('# 乙\n');
  await library.putArticle(a);
  await library.putArticle(b);
  await library.putArticle({ ...(await library.getArticle(b.id))!, title: '甲' });
  assert.equal(library.pathOf(b.id), '甲 2.md');
});

test('a file changed outside is not overwritten: the write reports a conflict', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const article = createArticle('# 稿子\n');
  await library.putArticle(article);
  disk.files.set('稿子.md', { content: '# 稿子\n\nClaude Code 改的', mtime: disk.tick() });
  const stale = (await library.getArticle(article.id))!;
  await assert.rejects(library.putArticle({ ...stale, markdown: '# 稿子\n\n编辑器里的' }), (error) => {
    assert.ok(error instanceof WorkspaceConflict);
    assert.equal(error.diskMarkdown, '# 稿子\n\nClaude Code 改的');
    return true;
  });
  assert.equal(disk.files.get('稿子.md')?.content, '# 稿子\n\nClaude Code 改的', '硬盘上的没被覆盖');
  // 作者选了保留自己的：以硬盘那次为底，再写就能写进去
  const conflict = disk.files.get('稿子.md')!;
  library.acceptDisk(article.id, conflict.content, conflict.mtime);
  await library.putArticle({ ...(await library.getArticle(article.id))!, markdown: '# 稿子\n\n编辑器里的' });
  assert.equal(disk.files.get('稿子.md')?.content, '# 稿子\n\n编辑器里的');
});

test('outside changes are reported once; our own writes are not', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const article = createArticle('# 稿子\n');
  await library.putArticle(article);
  const changes: string[] = [];
  library.onExternal(({ article: changed, kind }) => changes.push(`${kind}:${changed.markdown}`));
  await library.reload();
  assert.deepEqual(changes, [], '自己写的不算外部改动');
  disk.files.set('稿子.md', { content: '外面改的', mtime: disk.tick() });
  disk.files.set('外面新建的.md', { content: '新', mtime: disk.tick() });
  await library.reload();
  assert.deepEqual(changes, ['changed:外面改的']);
  assert.ok((await library.listArticles()).some((item) => item.title === '外面新建的'));
  disk.files.delete('稿子.md');
  await library.reload();
  assert.deepEqual(changes, ['changed:外面改的', 'removed:外面改的']);
});

test('folders: rename carries articles along; delete moves contents up and trashes the folder', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const series = await library.createFolder(undefined, '系列');
  const season = await library.createFolder(series.id, '第一季');
  const article = createArticle('# 稿子\n');
  await library.putArticle({ ...article, folderId: season.id });
  assert.ok(disk.files.has('系列/第一季/稿子.md'));

  const renamed = await library.renameFolder(series.id, '专栏');
  assert.equal(renamed, '专栏');
  assert.equal(library.pathOf(article.id), '专栏/第一季/稿子.md');
  assert.deepEqual(library.folders.map((f) => [f.id, f.parentId]).sort(), [['专栏', undefined], ['专栏/第一季', '专栏']]);
  assert.equal((await library.getArticle(article.id))?.folderId, '专栏/第一季');

  const moved = await library.removeFolder('专栏/第一季');
  assert.equal(moved, 1);
  assert.equal(library.pathOf(article.id), '专栏/稿子.md');
  assert.deepEqual(disk.trashed, ['专栏/第一季']);
  assert.deepEqual(library.folders.map((f) => f.id), ['专栏']);
});

test('deleting an article puts the file in the trash; versions live outside the folder', async () => {
  const disk = new FakeDisk();
  const library = await openLibrary(disk);
  const article = createArticle('# 稿子\n');
  await library.putArticle(article);
  await library.addVersion({ id: 'v1', articleId: article.id, markdown: '旧', label: '自动保存', savedAt: 1, chars: 1 });
  await library.addVersion({ id: 'v2', articleId: article.id, markdown: '更旧', label: '自动保存', savedAt: 2, chars: 2 });
  assert.deepEqual((await library.listVersions(article.id)).map((v) => v.id), ['v2', 'v1']);
  assert.ok(disk.data.has(`versions/${article.id}`));
  assert.ok(![...disk.files.keys()].some((path) => path.includes('version')), '历史版本不放进工作区');
  await library.deleteArticle(article.id);
  assert.deepEqual(disk.trashed, ['稿子.md']);
  assert.equal(await library.getArticle(article.id), undefined);
});
