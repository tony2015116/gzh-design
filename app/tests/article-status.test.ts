import test from 'node:test';
import assert from 'node:assert/strict';
import { articleStatus } from '../src/features/library/articleStatus';
import { metaForCopy } from '../src/features/library/libraryModel';
import { buildTree } from '../src/features/library/folders';
import type { Article } from '../src/features/library/libraryModel';

const T = Date.UTC(2026, 11, 13, 8, 0);
const st = (meta: Article['meta'], updatedAt: number, pending?: number) => articleStatus({ meta, updatedAt }, pending).status;

test('文章状态：待审优先，其次看推送 / 定稿里较晚的那件事，之后又改过加橙点', () => {
  assert.equal(st({}, T), 'draft');
  assert.equal(st({ draftPushedAt: T }, T + 2000), 'pushed', '推送前后几秒内的保存不算改过');
  assert.equal(st({ draftPushedAt: T }, T + 60_000), 'changed');
  assert.equal(st({ finalizedAt: T }, T), 'final');
  assert.equal(st({ finalizedAt: T }, T + 60_000), 'final-changed');
  assert.equal(st({ finalizedAt: T, draftPushedAt: T + 1000 }, T + 1000), 'pushed', '定稿后又推送了：显示已推');
  assert.equal(st({ draftPushedAt: T, finalizedAt: T + 1000 }, T + 1000), 'final', '推送后又标定稿：显示定稿');
  assert.equal(st({ draftPushedAt: T }, T + 60_000, 3), 'review');
  assert.equal(articleStatus({ meta: {}, updatedAt: T }, 3).label, '待审 3');
  assert.equal(articleStatus({ meta: { draftPushedAt: T }, updatedAt: T + 60_000 }).group, 'pushed');
});

test('复制一份不带定稿和推送信息', () => {
  assert.deepEqual(metaForCopy({ author: 'a', finalizedAt: T, draftPushedAt: T, draftMediaId: 'm' }), { author: 'a' });
});

test('按状态筛选：只留符合的文章，有符合的文件夹自动展开', () => {
  const article = (id: string, folderId?: string, meta: Article['meta'] = {}): Article => ({ id, title: id, titleLocked: true, markdown: id, meta, folderId, createdAt: T, updatedAt: T });
  const folders = [{ id: 'f1', name: '随笔', createdAt: T }, { id: 'f2', name: '空的', createdAt: T }];
  const articles = [article('a', 'f1', { finalizedAt: T }), article('b', 'f1'), article('c', 'f2'), article('d', undefined, { finalizedAt: T })];
  const rows = buildTree(folders, articles, new Set(), '', (item) => Boolean(item.meta.finalizedAt));
  assert.deepEqual(rows.map((row) => row.kind === 'folder' ? `[${row.folder.name}]` : row.article.id), ['[随笔]', 'a', 'd']);
});
