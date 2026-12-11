import test from 'node:test';
import assert from 'node:assert/strict';
import { coverKey, isInvalidMedia, saveWithCover, unwrap } from '../src/services/wechatDraft';
import { hostCover, needsHosting } from '../src/features/publish/coverImage';

const invalidMedia = () => Object.assign(new Error('封面图无效，请重新选择封面。'), { code: 40007 });

function recorder() {
  const log: string[] = [];
  let next = 0;
  return {
    log,
    upload: async () => { const id = `media-${++next}`; log.push(`upload:${id}`); return id; },
  };
}

test('an unchanged cover reuses the saved media id and uploads nothing', async () => {
  const r = recorder();
  const out = await saveWithCover({
    key: 'https://img.example/cover.png',
    known: { key: 'https://img.example/cover.png', mediaId: 'old-media' },
    upload: r.upload,
    save: async (thumb) => { r.log.push(`save:${thumb}`); return 'draft-1'; },
  });
  assert.deepEqual(r.log, ['save:old-media']);
  assert.deepEqual(out, { result: 'draft-1', mediaId: 'old-media', uploaded: false });
});

test('a changed cover uploads a new media and saves with it', async () => {
  const r = recorder();
  const out = await saveWithCover({
    key: 'https://img.example/new.png',
    known: { key: 'https://img.example/old.png', mediaId: 'old-media' },
    upload: r.upload,
    save: async (thumb) => { r.log.push(`save:${thumb}`); return 'draft-1'; },
  });
  assert.deepEqual(r.log, ['upload:media-1', 'save:media-1']);
  assert.equal(out.uploaded, true);
  assert.equal(out.mediaId, 'media-1');
});

test('first push with nothing remembered uploads once', async () => {
  const r = recorder();
  await saveWithCover({ key: 'k', upload: r.upload, save: async (thumb) => { r.log.push(`save:${thumb}`); } });
  assert.deepEqual(r.log, ['upload:media-1', 'save:media-1']);
});

test('a reused media deleted in the backend (40007) is uploaded again, once', async () => {
  const r = recorder();
  const out = await saveWithCover({
    key: 'k',
    known: { key: 'k', mediaId: 'gone' },
    upload: r.upload,
    save: async (thumb) => {
      r.log.push(`save:${thumb}`);
      if (thumb === 'gone') throw invalidMedia();
      return 'ok';
    },
  });
  assert.deepEqual(r.log, ['save:gone', 'upload:media-1', 'save:media-1']);
  assert.equal(out.mediaId, 'media-1');
});

test('other save errors are not retried and do not upload a cover', async () => {
  const r = recorder();
  await assert.rejects(saveWithCover({
    key: 'k',
    known: { key: 'k', mediaId: 'old' },
    upload: r.upload,
    save: async () => { throw Object.assign(new Error('正文太长'), { code: 45002 }); },
  }), /正文太长/);
  assert.deepEqual(r.log, []);
});

test('a fresh upload that still fails with 40007 is reported, not looped', async () => {
  const r = recorder();
  let saves = 0;
  await assert.rejects(saveWithCover({
    key: 'k',
    known: { key: 'k', mediaId: 'gone' },
    upload: r.upload,
    save: async () => { saves++; throw invalidMedia(); },
  }), /封面图无效/);
  assert.equal(saves, 2);
  assert.deepEqual(r.log, ['upload:media-1']);
});

test('unwrap keeps the WeChat error code so 40007 can be recognised', async () => {
  const error: Error & { code?: number } = await unwrap<never>(Promise.resolve({ ok: false as const, error: '封面图无效，请重新选择封面。', code: 40007 })).catch((e: Error & { code?: number }) => e);
  assert.equal(error.code, 40007);
  assert.equal(isInvalidMedia(error), true);
  assert.equal(isInvalidMedia(new Error('invalid media_id hint')), true);
  assert.equal(isInvalidMedia(Object.assign(new Error('x'), { code: 45002 })), false);
});

test('cover keys: links as-is, local images as a short stable fingerprint', () => {
  assert.equal(coverKey('https://img.example/a.png'), 'https://img.example/a.png');
  const big = `data:image/png;base64,${'A'.repeat(50_000)}`;
  const key = coverKey(big);
  assert.match(key, /^data:\d+:[0-9a-f]+$/);
  assert.ok(key.length < 40, 'the whole image is not stored again');
  assert.equal(coverKey(big), key);
  assert.notEqual(coverKey(`${big}B`), key);
});

test('a picked cover is compressed then uploaded to PicGo', async () => {
  const steps: string[] = [];
  const out = await hostCover(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), {
    prepare: async (blob) => { steps.push(`prepare:${blob.size}`); return blob; },
    upload: async () => { steps.push('upload'); return 'https://img.example/cover.png'; },
  });
  assert.deepEqual(out, { ok: true, url: 'https://img.example/cover.png' });
  assert.deepEqual(steps, ['prepare:3', 'upload']);
});

test('old local data: covers can be hosted too; failures fall back with a reason', async () => {
  const dataUrl = 'data:image/png;base64,AQID';
  assert.equal(needsHosting(dataUrl), true);
  assert.equal(needsHosting('https://img.example/a.png'), false);
  assert.equal(needsHosting(undefined), false);
  let uploadedSize = 0;
  const ok = await hostCover(dataUrl, { prepare: async (b) => b, upload: async (b) => { uploadedSize = b.size; return 'https://img.example/x.png'; } });
  assert.deepEqual(ok, { ok: true, url: 'https://img.example/x.png' });
  assert.equal(uploadedSize, 3);
  const failed = await hostCover(dataUrl, { prepare: async (b) => b, upload: async () => { throw new Error('PicGo 连接不上'); } });
  assert.deepEqual(failed, { ok: false, reason: 'PicGo 连接不上' });
});
