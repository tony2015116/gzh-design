import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePicgoResponse, uploadImageBlob } from '../src/services/imageUpload';
import { uploadEmbeddedImages } from '../src/features/images/uploadEmbedded';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('uploads always go to PicGo and failures throw instead of falling back to Base64', async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ success: true, result: ['https://img.example/a.png'] }));
    }) as typeof fetch;
    assert.equal(await uploadImageBlob(new Blob(['x'], { type: 'image/png' })), 'https://img.example/a.png');
    assert.equal(calls[0], 'http://127.0.0.1:36677/upload');

    globalThis.fetch = (async () => { throw new TypeError('connect ECONNREFUSED'); }) as typeof fetch;
    await assert.rejects(uploadImageBlob(new Blob(['x'], { type: 'image/png' })), /PicGo 连接不上/);
  } finally {
    globalThis.fetch = original;
  }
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
