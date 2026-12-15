import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCAL_MAX_BYTES, localSizing } from '../src/services/imagePrepare';
import { storeArticleImage } from '../src/services/articleImageStore';
import { PicgoOfflineError, contentHash, hostLocalImages, loadHostedLinks, localImageNamesIn, rememberHostedLink, replaceLocalRefs, replaceUrlRefs } from '../src/services/hostedLinks';
import { downloadImagesToLocal, localNameForUrl } from '../src/features/images/downloadToLocal';
import { loadImageStoreMode, loadLocalCompress } from '../src/services/imageStoreMode';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
};
const png = (text: string) => new Blob([text], { type: 'image/png' });

test('设置：默认先存在本机、太大的照片自动压缩', () => {
  const store = memory();
  assert.equal(loadImageStoreMode(store), 'local');
  assert.equal(loadLocalCompress(store), 'auto');
  store.setItem('luobo_image_store_mode', 'picgo');
  store.setItem('luobo_image_local_compress', 'original');
  assert.equal(loadImageStoreMode(store), 'picgo');
  assert.equal(loadLocalCompress(store), 'original');
});

test('本机原图（规则 A）：只看宽度；大照片重存；截图、PNG、动图不动', () => {
  const photo = { width: 4000, height: 3000, bytes: 6_000_000, mime: 'image/jpeg' };
  assert.deepEqual(localSizing(photo, 'auto'), { action: 'encode', width: 2560, height: 1920 });
  // 长截图：宽没超，高度再长也不缩
  assert.deepEqual(localSizing({ width: 1080, height: 6000, bytes: 900_000, mime: 'image/jpeg' }, 'auto'), { action: 'keep' });
  // 宽没超但体积大：同尺寸重存
  assert.deepEqual(localSizing({ width: 2000, height: 1500, bytes: LOCAL_MAX_BYTES + 1, mime: 'image/jpeg' }, 'auto'), { action: 'encode', width: 2000, height: 1500 });
  assert.deepEqual(localSizing({ width: 5000, height: 3000, bytes: 9_000_000, mime: 'image/png' }, 'auto'), { action: 'keep' }, 'PNG 不动');
  assert.deepEqual(localSizing({ width: 5000, height: 3000, bytes: 9_000_000, mime: 'image/gif' }, 'auto'), { action: 'keep' }, '动图不动');
  assert.deepEqual(localSizing(photo, 'original'), { action: 'keep' }, '选了原样保存');
});

test('插图：先存在本机时直接存 images/，不碰 PicGo；插入时传图床就先传 PicGo', async () => {
  const saved: string[] = [];
  let uploads = 0;
  const deps = {
    bridge: {} as never,
    save: async (name: string) => { saved.push(name); return `images/${name}`; },
    upload: async () => { uploads++; return 'https://img.example.com/a.png'; },
    prepareLocal: async (blob: Blob) => blob,
  };
  const local = await storeArticleImage(png('x'), { ...deps, mode: 'local' });
  assert.match(local, /^images\/luobo-.*\.png$/);
  assert.equal(uploads, 0);
  const hosted = await storeArticleImage(png('x'), { ...deps, mode: 'picgo' });
  assert.equal(hosted, 'https://img.example.com/a.png');
  assert.equal(uploads, 1);
  // 网页版没有本机文件夹：就算选了本机也只能传图床
  assert.equal(await storeArticleImage(png('x'), { ...deps, bridge: null, mode: 'local' }), 'https://img.example.com/a.png');
});

test('按需上传：传过且没改的直接用；改过的重新传；PicGo 不在线且有要传的才报', async () => {
  const store = memory();
  const files: Record<string, Blob> = { 'a.png': png('A'), 'b.png': png('B') };
  let uploads = 0;
  let online = true;
  const deps = {
    store,
    read: async (name: string) => { if (!files[name]) throw new Error('文件不在了'); return files[name]; },
    upload: async () => `https://img.example.com/${++uploads}.png`,
    online: async () => online,
  };
  const first = await hostLocalImages(['a.png', 'b.png', 'a.png'], deps);
  assert.deepEqual(first.links, { 'a.png': 'https://img.example.com/1.png', 'b.png': 'https://img.example.com/2.png' });
  assert.equal(first.uploaded, 2);

  online = false;
  const again = await hostLocalImages(['a.png', 'b.png'], deps);
  assert.equal(again.reused, 2, 'PicGo 不在线也能用以前传过的');
  assert.equal(again.uploaded, 0);

  files['b.png'] = png('B 改过了');
  await assert.rejects(hostLocalImages(['a.png', 'b.png'], deps), (error) => error instanceof PicgoOfflineError && error.pending === 1);
  online = true;
  const changed = await hostLocalImages(['b.png', 'gone.png'], deps);
  assert.equal(changed.links['b.png'], 'https://img.example.com/3.png', '图片改过就重新传');
  assert.deepEqual(changed.failed, [{ name: 'gone.png', reason: '文件不在了' }]);
  assert.equal(loadHostedLinks(store)['b.png'].url, 'https://img.example.com/3.png');
});

test('导出图床版：本机路径换成图床链接，没有链接的保持原样；下载到本机只换完整的地址', () => {
  const md = '![](images/a.png)\n<img src="./images/b.png">\n::: card avatar="images/c.png"\n![](images/a.png.bak)';
  assert.deepEqual(localImageNamesIn(md), ['a.png', 'b.png', 'c.png', 'a.png.bak']);
  assert.equal(replaceLocalRefs(md, { 'a.png': 'https://x/a.png', 'b.png': 'https://x/b.png' }),
    '![](https://x/a.png)\n<img src="https://x/b.png">\n::: card avatar="images/c.png"\n![](images/a.png.bak)');
  const web = '![](https://x/a.png)\n![](https://x/a.png?v=2)\n<img src="https://x/a.png">';
  assert.equal(replaceUrlRefs(web, { 'https://x/a.png': 'images/a.png' }), '![](images/a.png)\n![](https://x/a.png?v=2)\n<img src="images/a.png">');
});

test('下载到本机：用链接里的文件名、扩展名跟着内容走；记下原链接，以后复制不重复上传', async () => {
  assert.equal(localNameForUrl('https://cdn.x.com/2026/%E6%B2%B3%E8%BE%B9.webp?x=1', 'image/jpeg', 0), '河边.jpg');
  assert.equal(localNameForUrl('https://cdn.x.com/', 'image/png', 2), '图片-3.png');
  assert.equal(localNameForUrl('https://cdn.x.com/a:b*c.png', 'image/png', 0), 'a-b-c.png');
  const remembered: Array<[string, string, string]> = [];
  const blob = png('图床上的图');
  const result = await downloadImagesToLocal(['https://cdn.x.com/a.png', 'https://cdn.x.com/bad.png', 'https://cdn.x.com/a.png'], {
    fetch: async (url) => (url.includes('bad') ? new Blob(['<html>'], { type: 'text/html' }) : blob),
    prepare: async (data) => data,
    save: async (name) => `images/${name.replace('.png', '-2.png')}`,
    remember: (name, hash, url) => remembered.push([name, hash, url]),
  });
  assert.deepEqual(result.replacements, { 'https://cdn.x.com/a.png': 'images/a-2.png' });
  assert.equal(result.failed[0].reason, '下载下来的不是图片');
  assert.deepEqual(remembered, [['a-2.png', await contentHash(blob), 'https://cdn.x.com/a.png']]);
  // 记下的对照表能被复制时用上
  const store = memory();
  rememberHostedLink('a-2.png', await contentHash(blob), 'https://cdn.x.com/a.png', store);
  const hosted = await hostLocalImages(['a-2.png'], { store, read: async () => blob, upload: async () => 'https://不该传', online: async () => false });
  assert.deepEqual(hosted.links, { 'a-2.png': 'https://cdn.x.com/a.png' });
});
