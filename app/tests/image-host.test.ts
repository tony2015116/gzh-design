import test from 'node:test';
import assert from 'node:assert/strict';
import { githubImageUrls, parsePicgoResponse, DEFAULT_GITHUB_CONFIG } from '../src/services/imageUpload';
import { uploadEmbeddedImages } from '../src/features/images/uploadEmbedded';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('GitHub URLs match PicGo: raw.githubusercontent by default, custom domain when set', () => {
  const base = { ...DEFAULT_GITHUB_CONFIG, repo: 'tony/images', branch: 'main', path: 'img/', token: 't' };
  const raw = githubImageUrls(base, 'a b.jpg');
  assert.equal(raw.publicUrl, 'https://raw.githubusercontent.com/tony/images/main/img/a b.jpg');
  assert.equal(raw.apiUrl, 'https://api.github.com/repos/tony/images/contents/img/a%20b.jpg');
  const cdn = githubImageUrls({ ...base, customUrl: 'https://cdn.jsdelivr.net/gh/tony/images@main/' }, 'x.png');
  assert.equal(cdn.publicUrl, 'https://cdn.jsdelivr.net/gh/tony/images@main/img/x.png');
  assert.equal(githubImageUrls({ ...base, repo: 'https://github.com/tony/images/', path: '' }, 'x.png').publicUrl, 'https://raw.githubusercontent.com/tony/images/main/x.png');
});

test('PicGo responses', () => {
  assert.equal(parsePicgoResponse({ success: true, result: ['https://x/y.png'] }), 'https://x/y.png');
  assert.throws(() => parsePicgoResponse({ success: false, message: 'config not found' }), /config not found/);
  assert.throws(() => parsePicgoResponse(null), /PicGo 上传失败/);
});

test('embedded images are uploaded once each and replaced in place; failures are kept and reported', async () => {
  const markdown = `开头\n\n![图一](${PNG})\n\n中间 ![外链](https://ok/x.png)\n\n![图二](${PNG})\n\n![坏图](data:image/png;base64,AAAA)`;
  const seen: number[] = [];
  const result = await uploadEmbeddedImages(markdown, async (blob) => {
    seen.push(blob.size);
    if (blob.size < 10) throw new Error('上传被拒绝');
    return 'https://cdn.example/one.png';
  });
  assert.equal(result.uploaded, 2);
  assert.equal(seen.filter((size) => size >= 10).length, 1, 'identical images should be uploaded once');
  assert.equal(result.failed.length, 1);
  assert.match(result.failed[0], /坏图.*上传被拒绝/);
  assert.equal((result.markdown.match(/https:\/\/cdn\.example\/one\.png/g) || []).length, 2);
  assert.ok(result.markdown.includes('![外链](https://ok/x.png)'));
  assert.ok(result.markdown.includes('data:image/png;base64,AAAA'));
  assert.ok(result.markdown.startsWith('开头'));
});
