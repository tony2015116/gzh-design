import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GALLERY_KEY, addItems, exportGallery, filterItems, groupsOf, imageMarkdown, kindOf, loadGallery, nameFromFile, nameFromUrl,
  parseGalleryImport, removeItem, updateItem, type GalleryItem,
} from '../src/features/gallery/galleryStore';
import { prepareImage } from '../src/services/imagePrepare';
import { MERGEABLE_LIST_KEYS } from '../src/features/backup/backup';

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};
Object.assign(globalThis, { localStorage: storage, window: Object.assign(new EventTarget(), { addEventListener: () => {}, removeEventListener: () => {} }) });

test('图库：认动图、起名字、插入用的 Markdown', () => {
  assert.equal(kindOf('https://x.com/a.GIF?x=1'), 'gif');
  assert.equal(kindOf('https://x.com/a.png'), 'image');
  assert.equal(kindOf('whatever', 'image/gif'), 'gif', 'MIME 优先');
  assert.equal(nameFromFile('分割线-绿.png'), '分割线-绿');
  assert.equal(nameFromFile('image.png'), '图片', '截图默认名没信息量');
  assert.equal(nameFromUrl('https://img.x.cn/2026/%E7%AD%BE%E5%90%8D.gif'), '签名');
  assert.equal(imageMarkdown({ name: '名[字]\n', url: ' https://a.b/c.png ' }), '![名 字](https://a.b/c.png)', '说明里的方括号和换行会破坏 Markdown');
});

test('图库：同一地址只留一份，新加的按原顺序排最前；改名、分组、移除', () => {
  const first = addItems([], [{ url: 'https://a/1.png', name: '一' }, { url: 'ftp://bad', name: '坏' }]);
  assert.deepEqual(first.items.map((item) => item.name), ['一'], '不是 http(s) 的不收');
  const second = addItems(first.items, [{ url: 'https://a/2.gif', name: '二' }, { url: 'https://a/3.png', name: '三' }, { url: 'https://a/1.png', name: '重复' }]);
  assert.deepEqual(second.items.map((item) => item.name), ['二', '三', '一']);
  assert.equal(second.existed, 1);
  assert.equal(second.items[0].kind, 'gif', '没传 kind 时按后缀判断');

  const id = second.items[1].id;
  let items = updateItem(second.items, id, { name: '  三号 ', group: '分割线' });
  assert.equal(items[1].name, '三号');
  assert.equal(items[1].group, '分割线');
  items = updateItem(items, items[0].id, { group: '表情包' });
  assert.deepEqual(groupsOf(items), ['表情包', '分割线'].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  assert.deepEqual(removeItem(items, id).map((item) => item.name), ['二', '一']);
});

test('图库：按名字 / 分组搜索，按类型和分组筛选', () => {
  const items = addItems([], [
    { url: 'https://a/1.gif', name: '点赞动图', group: '表情包' },
    { url: 'https://a/2.png', name: '绿色分割线', group: '分割线' },
    { url: 'https://a/3.png', name: '签名' },
  ]).items;
  assert.deepEqual(filterItems(items, { kind: 'gif' }).map((item) => item.name), ['点赞动图']);
  assert.deepEqual(filterItems(items, { query: '分割' }).map((item) => item.name), ['绿色分割线']);
  assert.deepEqual(filterItems(items, { query: '表情 点赞' }).map((item) => item.name), ['点赞动图'], '几个词都要命中');
  assert.deepEqual(filterItems(items, { group: '' }).map((item) => item.name), ['签名'], '空字符串 = 未分组');
  assert.equal(filterItems(items, {}).length, 3);
});

test('图库：导出再导入原样回来；也认一行一个地址；坏文件说清楚', () => {
  const items = addItems([], [{ url: 'https://a/1.gif', name: '点赞', group: '表情包', width: 240, height: 240 }]).items;
  const back = parseGalleryImport(exportGallery(items));
  assert.deepEqual(back.map(({ url, name, group, kind, width }) => ({ url, name, group, kind, width })), [{ url: 'https://a/1.gif', name: '点赞', group: '表情包', kind: 'gif', width: 240 }]);
  assert.deepEqual(parseGalleryImport('https://a/x.png\nnot-a-url\nhttps://a/y.gif').map((item) => item.kind), ['image', 'gif']);
  assert.throws(() => parseGalleryImport(''), /空/);
  assert.throws(() => parseGalleryImport('{bad json'), /JSON/);
  assert.throws(() => parseGalleryImport('{"items":[{"url":"javascript:alert(1)"}]}'), /没有可用/);
});

test('图库：读本机存储时丢掉坏数据，恢复备份后同一地址只留一份；备份时按 id 合并', () => {
  store.set(GALLERY_KEY, JSON.stringify([
    { id: 'a', url: 'https://a/1.png', name: '一' },
    { id: 'b', url: 'https://a/1.png', name: '同一张' },
    { id: 'c', url: 'data:image/png;base64,AAAA', name: '内嵌' },
    'garbage',
  ]));
  assert.deepEqual(loadGallery().map((item: GalleryItem) => item.id), ['a']);
  store.set(GALLERY_KEY, '{not json');
  assert.deepEqual(loadGallery(), []);
  assert.ok(MERGEABLE_LIST_KEYS.includes(GALLERY_KEY));
});

test('动图不经过压缩（经过 canvas 只剩第一帧）', async () => {
  const gif = new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], { type: 'image/gif' });
  assert.equal(await prepareImage(gif), gif, '原样返回同一个文件');
});

test('传到图库：动图不压缩、其他图片先处理；失败的单独报告，成功的照样收进去', async () => {
  store.clear();
  const { uploadToGallery } = await import('../src/features/gallery/galleryUpload');
  const prepared: string[] = [];
  const result = await uploadToGallery(
    [new File(['g'], '点赞.gif', { type: 'image/gif' }), new File(['p'], '分割线.png', { type: 'image/png' }), new File(['x'], '坏.png', { type: 'image/png' })],
    '素材',
    undefined,
    {
      prepare: async (blob) => { prepared.push((blob as File).name); return blob; },
      upload: async (blob) => { if ((blob as File).name === '坏.png') throw new Error('PicGo 没开'); return `https://img.example/${encodeURIComponent((blob as File).name)}`; },
    },
  );
  assert.deepEqual(prepared, ['分割线.png', '坏.png'], '动图跳过处理');
  assert.deepEqual(result.added.map((item) => [item.name, item.kind, item.group]), [['点赞', 'gif', '素材'], ['分割线', 'image', '素材']]);
  assert.deepEqual(result.failed, [{ name: '坏.png', reason: 'PicGo 没开' }]);
  assert.equal(loadGallery().length, 2, '写进了本机存储');
});

test('图库可以用单独的 PicGo 配置：填了就带上那套配置名，没填和文章配图一样', async () => {
  const { galleryPicgoConfig, uploadGalleryBlob, uploadImageBlob } = await import('../src/services/imageUpload');
  const base = { url: 'http://127.0.0.1:36677/upload', secret: 's', configName: 'gzh-imagine-hosting', galleryConfigName: '' };
  assert.equal(galleryPicgoConfig(base).configName, 'gzh-imagine-hosting');
  assert.equal(galleryPicgoConfig({ ...base, galleryConfigName: ' gzh-gallery ' }).configName, 'gzh-gallery');
  assert.equal(galleryPicgoConfig({ ...base, galleryConfigName: 'gzh-gallery' }).secret, 's', '地址、密钥不变');
  // 旧版本存的设置没有这个字段
  assert.equal(galleryPicgoConfig({ url: base.url, secret: '', configName: '' } as typeof base).configName, '');

  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => { seen.push(String(url)); return Response.json({ success: true, result: ['https://img/x.png'] }); }) as typeof fetch;
  try {
    store.set('picgo_upload_config', JSON.stringify({ ...base, galleryConfigName: 'gzh-gallery' }));
    await uploadGalleryBlob(new Blob(['x'], { type: 'image/png' }));
    await uploadImageBlob(new Blob(['x'], { type: 'image/png' }));
    assert.equal(new URL(seen[0]).searchParams.get('configName'), 'gzh-gallery', '图库走自己的配置');
    assert.equal(new URL(seen[1]).searchParams.get('configName'), 'gzh-imagine-hosting', '文章配图不受影响');
  } finally {
    globalThis.fetch = realFetch;
  }
});
