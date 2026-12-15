import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

test('插入时同时传到图床：PicGo 用不了时先存进 images/，记成待同步；能用时直接返回图床链接', async () => {
  const { storeArticleImage, loadPendingImages, pendingImagesIn } = await import('../src/services/articleImageStore');
  store.clear();
  const png = new Blob(['x'], { type: 'image/png' });
  assert.equal(await storeArticleImage(png, { upload: async () => 'https://cdn/x.png', bridge: null }), 'https://cdn/x.png');

  const saved: string[] = [];
  const path = await storeArticleImage(png, {
    upload: async () => { throw new Error('PicGo 连接不上'); },
    bridge: {} as never,
    mode: 'picgo',
    save: async (name) => { saved.push(name); return `images/${name}`; },
  });
  assert.match(path, /^images\/luobo-\d{8}-\d{6}-[a-z0-9]+\.png$/);
  assert.deepEqual(loadPendingImages(), [path]);
  assert.deepEqual(pendingImagesIn(`![猫](${path})\n![旧](images/imported.jpg)`), [path], '从链接导入、本来就放本机的图不算');

  // 网页版没有本机文件夹：照旧报错
  await assert.rejects(storeArticleImage(png, { upload: async () => { throw new Error('PicGo 连接不上'); }, bridge: null }), /PicGo/);
});

test('PicGo 能用了：把待同步的图传上去、换成链接、从清单里去掉；PicGo 不在线时不动', async () => {
  const { addPendingImage, loadPendingImages } = await import('../src/services/articleImageStore');
  const { syncPendingImages } = await import('../src/features/images/usePicgoSync');
  store.clear();
  addPendingImage('images/a.png');
  addPendingImage('images/b.png');
  const md = '![a](images/a.png)\n\n![b](images/b.png)\n\n![导入的](images/keep.jpg)\n';

  assert.equal(await syncPendingImages(md, { online: async () => false }), null);
  assert.equal(await syncPendingImages('没有图', { online: async () => true }), null);

  const uploaded: string[] = [];
  const result = await syncPendingImages(md, {
    online: async () => true,
    read: async (src) => new Blob([src], { type: 'image/png' }),
    upload: async (blob) => {
      const name = await blob.text();
      if (name.includes('b.png')) throw new Error('Bad credentials');
      uploaded.push(name);
      return 'https://cdn/a.png';
    },
  });
  assert.deepEqual(uploaded, ['images/a.png']);
  assert.ok(result);
  assert.equal(result.uploaded, 1);
  assert.match(result.markdown, /!\[a\]\(<?https:\/\/cdn\/a\.png>?\)/);
  assert.match(result.markdown, /images\/b\.png/, '失败的留着，下次再传');
  assert.match(result.markdown, /images\/keep\.jpg/, '不在清单里的本机图不动');
  assert.deepEqual(loadPendingImages(), ['images/b.png']);
  assert.match(result.failed[0], /Bad credentials/);
});
