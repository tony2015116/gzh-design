import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addItems, addTagsTo, cleanTags, filterItems, groupCounts, groupsOf, loadGallery, loadSavedGroups, parseGalleryImport, exportGallery,
  removeItems, renameGroup, saveGroups, setGroupOf, splitTags, tagsOf, updateItem, GALLERY_KEY,
} from '../src/features/gallery/galleryStore';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); }, map };
};

const base = () => addItems([], [
  { url: 'https://x.com/a.png', name: '秋天封面', group: '封面', tags: ['秋天', '#暖色'] },
  { url: 'https://x.com/b.gif', name: '点赞', group: '表情包', tags: ['开心'], kind: 'gif' },
  { url: 'https://x.com/c.png', name: '二维码', tags: ['结尾'] },
]).items;

test('标签：去 #、去空白和重复，最多 10 个；输入框按空格逗号拆', () => {
  assert.deepEqual(cleanTags(['#秋天', '秋天', ' 暖 色 ', '', 3, '＃开头']), ['秋天', '暖色', '开头']);
  assert.equal(cleanTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 10);
  assert.deepEqual(splitTags('秋天 暖色，#开头、结尾'), ['秋天', '暖色', '开头', '结尾']);
});

test('旧数据没有标签照样能读；导出导入带着标签', () => {
  const storage = memory();
  storage.setItem(GALLERY_KEY, JSON.stringify([{ id: 'g1', url: 'https://x.com/old.png', name: '老图', group: '', kind: 'image', addedAt: 1 }]));
  assert.deepEqual(loadGallery(storage)[0].tags, []);
  const items = base();
  assert.deepEqual(parseGalleryImport(exportGallery(items))[0].tags, ['秋天', '暖色']);
});

test('按标签筛选（每个都要有）；搜索也搜得到标签', () => {
  const items = base();
  assert.deepEqual(filterItems(items, { tags: ['秋天', '暖色'] }).map((item) => item.name), ['秋天封面']);
  assert.deepEqual(filterItems(items, { tags: ['秋天', '开心'] }), []);
  assert.deepEqual(filterItems(items, { query: '#结尾' }).map((item) => item.name), ['二维码']);
  assert.deepEqual(filterItems(items, { group: '' }).map((item) => item.name), ['二维码']);
});

test('多选：移分组、加标签、删除；编辑一张的标签', () => {
  let items = base();
  const ids = items.filter((item) => item.group !== '封面').map((item) => item.id);
  items = setGroupOf(items, ids, '常用');
  assert.deepEqual([...groupCounts(items)].sort(), [['封面', 1], ['常用', 2]].sort());
  items = addTagsTo(items, ids, ['结尾', '新']);
  assert.deepEqual(items.find((item) => item.name === '二维码')!.tags, ['结尾', '新']);
  items = updateItem(items, items[0].id, { tags: ['只剩一个'] });
  assert.deepEqual(items[0].tags, ['只剩一个']);
  // 用得多的排前面：新、结尾各 2 张，开心、只剩一个各 1 张
  assert.deepEqual(tagsOf(items).map((item) => item.count), [2, 2, 1, 1]);
  assert.deepEqual(new Set(tagsOf(items).slice(0, 2).map((item) => item.tag)), new Set(['新', '结尾']));
  assert.equal(removeItems(items, ids).length, 1);
});

test('分组：建好的空分组也显示；改名会并入；改成空等于删除分组', () => {
  const storage = memory();
  saveGroups(['空分组', ' 封面 ', '空分组'], storage);
  assert.deepEqual(loadSavedGroups(storage), ['空分组', '封面']);
  const items = base();
  assert.deepEqual(groupsOf(items, loadSavedGroups(storage)), ['表情包', '封面', '空分组'].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  assert.deepEqual(renameGroup(items, '表情包', '封面').map((item) => item.group), ['封面', '封面', '']);
  assert.deepEqual(renameGroup(items, '封面', '').map((item) => item.group), ['', '表情包', '']);
  saveGroups([], storage);
  assert.equal(storage.map.size, 0);
});

test('上传的封面收进图库「封面」分组：建好分组；同一个地址不重复；本机地址不收', async () => {
  const { keepCoverInGallery, COVER_GROUP } = await import('../src/features/gallery/galleryStore');
  const storage = memory();
  assert.equal(keepCoverInGallery('https://x.com/cover.png', '秋天封面.png', storage), true);
  assert.equal(keepCoverInGallery('https://x.com/cover.png', '再来一次.png', storage), false);
  assert.equal(keepCoverInGallery('data:image/png;base64,AAAA', 'x.png', storage), false);
  const items = loadGallery(storage);
  assert.deepEqual(items.map((item) => [item.name, item.group]), [['秋天封面', COVER_GROUP]]);
  assert.deepEqual(loadSavedGroups(storage), [COVER_GROUP]);
});
