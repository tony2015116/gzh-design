import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_VERSION_INTERVAL, deriveTitle, formatTime, markdownFileName, shouldAutoVersion, UNTITLED, versionsToPrune, type ArticleVersion } from '../src/features/library/libraryModel';

test('title comes from the first H1, skipping numbering parts', () => {
  assert.equal(deriveTitle('# 01 | 完整排版演示 | /// MARKDOWN GUIDE\n\n正文'), '完整排版演示');
  assert.equal(deriveTitle('# 为什么要拆**短段落**'), '为什么要拆短段落');
  assert.equal(deriveTitle('\n\n第一行正文就当标题\n第二行'), '第一行正文就当标题');
  assert.equal(deriveTitle('   \n'), UNTITLED);
  assert.equal([...deriveTitle('# ' + '长'.repeat(60))].length, 41);
});

test('auto versions need both a change and enough time', () => {
  const last = { markdown: 'a', savedAt: 1_000 };
  assert.equal(shouldAutoVersion('a', undefined, 0), true);
  assert.equal(shouldAutoVersion('', undefined, 0), false);
  assert.equal(shouldAutoVersion('a', last, 1_000 + AUTO_VERSION_INTERVAL * 2), false);
  assert.equal(shouldAutoVersion('b', last, 1_000 + AUTO_VERSION_INTERVAL - 1), false);
  assert.equal(shouldAutoVersion('b', last, 1_000 + AUTO_VERSION_INTERVAL), true);
});

test('only the newest versions are kept', () => {
  const versions = Array.from({ length: 53 }, (_, index) => ({ id: `v${index}` }) as ArticleVersion);
  assert.deepEqual(versionsToPrune(versions, 50), ['v50', 'v51', 'v52']);
  assert.deepEqual(versionsToPrune(versions.slice(0, 10), 50), []);
});

test('download names are safe on Windows', () => {
  assert.equal(markdownFileName('a/b:c*?"<>|d'), 'a b c d.md');
  assert.equal(markdownFileName('很长的标题…'), '很长的标题.md');
  assert.equal(markdownFileName('  '), `${UNTITLED}.md`);
});

test('relative times', () => {
  const now = new Date(2026, 11, 2, 15, 0).getTime();
  assert.equal(formatTime(now - 20_000, now), '刚刚');
  assert.equal(formatTime(now - 5 * 60_000, now), '5 分钟前');
  assert.equal(formatTime(new Date(2026, 11, 2, 9, 5).getTime(), now), '今天 09:05');
  assert.equal(formatTime(new Date(2026, 11, 1, 22, 30).getTime(), now), '昨天 22:30');
  assert.equal(formatTime(new Date(2025, 0, 3, 8, 0).getTime(), now), '2025年1月3日 08:00');
});

test('a cover card title wins over chapter headings', () => {
  assert.equal(deriveTitle('<CoverCard title="时间账本" kicker="NO. 1">\n文 / 我\n</CoverCard>\n\n# 01 | 第一章 | LEDGER'), '时间账本');
  assert.equal(deriveTitle('# 真标题\n\n<CoverCard title="后面的卡片"></CoverCard>'), '真标题');
});
