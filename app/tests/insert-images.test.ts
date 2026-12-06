import test from 'node:test';
import assert from 'node:assert/strict';
import { insertImages, pickImageFiles, type EditorAdapter } from '../src/features/images/insertImages';

function fakeEditor(initial: string) {
  let value = initial;
  const history: string[] = [];
  const editor: EditorAdapter = {
    getValue: () => value,
    replaceRange: (from, to, text) => { value = value.slice(0, from) + text + value.slice(to); history.push(value); },
  };
  return { editor, get value() { return value; }, history };
}

const png = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });

test('several images become separate paragraphs, in order, each with its own link', async () => {
  const doc = fakeEditor('前文结尾。后文开头。');
  let n = 0;
  const count = await insertImages([png('封面.png'), png('image.png')], doc.editor, 5, 5, {
    prepare: async (blob) => blob,
    upload: async () => `https://img.example/${++n}.png`,
  });
  assert.equal(count, 2);
  assert.equal(doc.value, '前文结尾。\n\n![封面](https://img.example/1.png)\n\n![图片](https://img.example/2.png)\n\n后文开头。');
  assert.match(doc.history[0], /上传中 1\/2.*\n\n!\[上传中 2\/2/s, '先放好带进度的占位');
});

test('a failed upload removes only its own placeholder and reports it', async () => {
  const doc = fakeEditor('');
  const errors: string[] = [];
  const count = await insertImages([png('a.png'), png('b.png')], doc.editor, 0, 0, {
    prepare: async (blob) => blob,
    upload: async (blob) => { if ((blob as File).name === 'a.png') throw new Error('PicGo 连接不上'); return 'https://img.example/b.png'; },
    onError: (name, reason) => errors.push(`${name}:${reason}`),
  });
  assert.equal(count, 1);
  assert.equal(doc.value, '![b](https://img.example/b.png)\n');
  assert.deepEqual(errors, ['a.png:PicGo 连接不上']);
});

test('blank lines around the images are not doubled', async () => {
  const doc = fakeEditor('第一段\n\n第二段');
  await insertImages([png('a.png')], doc.editor, 3, 3, { prepare: async (blob) => blob, upload: async () => 'https://img.example/a.png' });
  assert.equal(doc.value, '第一段\n\n![a](https://img.example/a.png)\n\n第二段');
});

test('only image files are picked from a drop', () => {
  const text = new File(['x'], 'notes.txt', { type: 'text/plain' });
  assert.deepEqual(pickImageFiles([text, png('a.png')]).map((file) => file.name), ['a.png']);
  assert.deepEqual(pickImageFiles(null), []);
});
