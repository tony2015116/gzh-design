import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImagePrompt, parseImageResponse } from '../src/services/aiImage';

test('image prompt describes the scene, keeps text out of the picture, and follows the theme color', () => {
  const prompt = buildImagePrompt({
    alt: '深夜加班后关上电脑的人',
    purpose: '用场景带出读者的疲惫感。',
    type: 'scene',
    style: 'warm',
    anchor: { kind: 'paragraph', index: 3, excerpt: '那天我又写到凌晨两点，\n文章还是没人看。' },
  }, '#0F766E');
  assert.match(prompt, /正文插图/);
  assert.match(prompt, /深夜加班后关上电脑的人/);
  assert.match(prompt, /那天我又写到凌晨两点， 文章还是没人看/);
  assert.match(prompt, /#0F766E/);
  assert.match(prompt, /不要出现任何文字/);
  assert.match(buildImagePrompt({ alt: 'x', purpose: '', type: 'cover', style: 'unknown', anchor: { kind: 'heading', index: 0 } }), /横幅头图/);
});

test('image responses: base64 from GPT image models, url from some compatible services', () => {
  assert.deepEqual(parseImageResponse({ data: [{ b64_json: 'AAA' }] }), { kind: 'base64', data: 'AAA' });
  assert.deepEqual(parseImageResponse({ data: [{ url: 'https://x/y.png' }] }), { kind: 'url', url: 'https://x/y.png' });
  assert.throws(() => parseImageResponse({ data: [] }), /没有返回图片/);
  assert.throws(() => parseImageResponse({ error: { message: 'bad' } }), /没有返回图片/);
});
