import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBackup, checkManifest, imageUsers, parseBackup, planImageImport, planImport, renameImageRefs, uniqueImageName,
} from '../src/features/backup/backup';
import { friendlyReason } from '../src/features/backup/backupService';
import { addedByImport, rememberAddedByImport, snapshotLabel, snapshotName } from '../src/features/backup/snapshots';
import { FakeDisk } from './fakeWorkspace';
import { WorkspaceLibrary } from '../src/features/workspace/workspaceLibrary';
import { createArticle, type Article } from '../src/features/library/libraryModel';

const article = (id: string, markdown: string, updatedAt = 1, title = id): Article => ({ id, title, titleLocked: true, markdown, meta: {}, createdAt: 1, updatedAt });

test('备份清单：导出时记下数量；文件里少了东西能对出来', () => {
  const backup = buildBackup({ articles: [article('a', 'x')], versions: [], storage: {}, images: { 'p.png': 'AAAA', 'q.png': 'BBBB' } }, { includeSecrets: false });
  assert.deepEqual(backup.manifest, { articles: 1, versions: 0, images: 2, skills: 0 });
  const roundTrip = parseBackup(JSON.stringify(backup));
  assert.deepEqual(roundTrip.manifest, backup.manifest);
  assert.deepEqual(checkManifest(roundTrip), []);
  // 被截断：图片少了一张
  const truncated = JSON.parse(JSON.stringify(backup));
  delete truncated.images['q.png'];
  const issues = checkManifest(parseBackup(JSON.stringify(truncated)));
  assert.equal(issues.length, 1);
  assert.match(issues[0], /图片：备份清单上有 2 张，文件里只读出 1 张/);
  // 旧备份没有清单：不报
  const old = JSON.parse(JSON.stringify(backup));
  delete old.manifest;
  assert.deepEqual(checkManifest(parseBackup(JSON.stringify(old))), []);
  // 留底记着当时的工作区
  assert.equal(parseBackup(JSON.stringify({ ...backup, snapshot: { workspaceDir: 'D:/写作' } })).snapshot?.workspaceDir, 'D:/写作');
});

test('同名图片：内容一样跳过，不一样换名字（不和本机、也不和备份里的撞）', () => {
  assert.equal(uniqueImageName('a.jpg', new Set(['b.jpg'])), 'a.jpg');
  assert.equal(uniqueImageName('a.jpg', new Set(['a.jpg', 'a-2.jpg'])), 'a-3.jpg');
  assert.equal(uniqueImageName('A.JPG', new Set(['a.jpg'])), 'A-2.JPG');
  const plan = planImageImport(['新.png', '同.png', '异.png', '异-2.png'], ['同.png', '异.png'], new Set(['同.png']));
  assert.deepEqual(plan.add, ['新.png', '异-2.png']);
  assert.deepEqual(plan.same, ['同.png']);
  assert.deepEqual(plan.rename, { '异.png': '异-3.png' }, '异-2.png 备份里已经有了，要跳过');
});

test('换了名字的图片：正文里的引用跟着改，别的不动', () => {
  const md = [
    '![](images/异.png)',
    '![](./images/异.png "说明")',
    '<img src="images/异.png">',
    '::: card avatar="images/异.png"',
    '![](images/%E5%BC%82.png)',
    '![](images/异.png.bak) ![](images/不相干.png)',
  ].join('\n');
  const out = renameImageRefs(md, { '异.png': '异-3.png' });
  assert.equal(out, [
    '![](images/异-3.png)',
    '![](./images/异-3.png "说明")',
    '<img src="images/异-3.png">',
    '::: card avatar="images/异-3.png"',
    `![](images/${encodeURIComponent('异-3.png')})`,
    '![](images/异.png.bak) ![](images/不相干.png)',
  ].join('\n'));
  assert.equal(renameImageRefs(md, {}), md);
});

test('图片谁在用：正文里的写文章名，只在历史版本里的写「历史版本」', () => {
  const users = imageUsers([article('a', '![](images/x.png)', 1, '河边'), article('b', '无图', 1, '空')], [{ articleId: 'b', markdown: '![](images/y.png)' }, { articleId: 'gone', markdown: '![](images/z.png)' }]);
  assert.deepEqual(users.get('x.png'), ['《河边》']);
  assert.deepEqual(users.get('y.png'), ['《空》的历史版本']);
  assert.deepEqual(users.get('z.png'), ['《已删除的文章》的历史版本']);
});

test('恢复到新的空文件夹：备份里的文章全部算新增，不看本机有什么', () => {
  const backup = parseBackup(JSON.stringify(buildBackup({ articles: [article('a', '新', 1), article('b', '新', 1)], versions: [], storage: { k: 'v' } }, { includeSecrets: false })));
  const plan = planImport(backup, { articles: [article('a', '本机更新', 99)], storage: {} }, 'newFolder');
  assert.equal(plan.articles.length, 2);
  assert.equal(plan.summary.added, 2);
  assert.equal(plan.summary.keptLocal, 0);
  assert.equal(plan.clearLibrary, false, '新文件夹不清空任何东西');
  assert.equal(plan.storage.k, 'v');
});

test('读写失败的原因说人话', () => {
  assert.equal(friendlyReason('No such file or directory (os error 2)'), '文件不在了（可能被删掉或挪走了）');
  assert.equal(friendlyReason('Permission denied (os error 13)'), '没有权限读写');
  assert.equal(friendlyReason('No space left on device (os error 28)'), '磁盘空间不够');
  assert.equal(friendlyReason('奇怪的错'), '奇怪的错');
});

test('留底：名字就是时间；记下那次导入新增了哪些文章，只留最近 5 份', () => {
  const name = snapshotName(new Date(2026, 11, 15, 10, 32, 5));
  assert.equal(name, '2026-12-15 10-32-05.json');
  assert.equal(snapshotLabel(name), '12月15日 10:32');
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  for (let i = 0; i < 7; i++) rememberAddedByImport(`2026-12-1${i} 10-00-00.json`, [`a${i}`], storage);
  assert.deepEqual(addedByImport('2026-12-16 10-00-00.json', storage), ['a6']);
  assert.deepEqual(addedByImport('2026-12-10 10-00-00.json', storage), [], '太旧的不留');
  assert.equal(Object.keys(JSON.parse(map.get('luobo_snapshot_added_v1')!)).length, 5);
});

test('桌面工作区导入：一篇写不进去不拦住其他的，并说出是哪篇、为什么', async () => {
  const disk = new FakeDisk();
  const library = new WorkspaceLibrary(disk.bridge());
  await library.open('/ws');
  const local = createArticle('# 稿子\n');
  await library.putArticle(local);
  // 别的程序刚改过这个文件
  disk.files.set('稿子.md', { content: '# 稿子\n\n外面改的', mtime: disk.tick() });
  const incoming = { ...(await library.getArticle(local.id))!, markdown: '# 稿子\n\n备份里的' };
  const fresh = createArticle('# 新的一篇\n');
  const failed = await library.importLibrary([incoming, fresh], []);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].id, local.id);
  assert.match(failed[0].reason, /被别的程序改过/);
  assert.equal(disk.files.get('稿子.md')?.content, '# 稿子\n\n外面改的', '没有覆盖');
  assert.ok(await library.getArticle(fresh.id), '另一篇照样写进去了');
});
