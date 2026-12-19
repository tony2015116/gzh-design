// 导出快照：每个版式把同一篇覆盖全部元素的样例渲染成「复制到公众号」的 HTML，和存档逐字比对。
// 改样式是有意为之时，用 `UPDATE_SNAPSHOTS=1 npm test` 重新生成，再在 diff 里确认每一处变化。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Preview } from '../src/components/preview/Preview';
import { LAYOUT_STYLES } from '../src/core/style';
import { THEMES } from '../src/core/theme';
import { extractCssVariables, toWechatCompatibleHtml, validateWechatHtml } from '../src/core/wechatCompat';
import { pickArticleStyle } from '../src/core/wechatExport';

const root = process.cwd();
const sample = readFileSync(join(root, 'tests/fixtures/export-sample.md'), 'utf8');
const snapshotDir = join(root, 'tests/__snapshots__');
const update = process.env.UPDATE_SNAPSHOTS === '1';

/** 和 buildWechatCopyRoot 一样的兼容处理（DOM 相关的滚动卡改写除外），换行只为 diff 好读 */
function exportHtml(layoutId: string): string {
  const html = renderToStaticMarkup(React.createElement(Preview, { markdown: sample, layoutStyle: LAYOUT_STYLES[layoutId], theme: THEMES.emerald }))
    // React 服务端渲染会给图片加 <link rel="preload">，浏览器里的预览 DOM 没有它
    .replace(/<link rel="preload"[^>]*\/>/g, '');
  const open = /^<div[^>]*>/.exec(html)![0];
  const rootStyle = (/style="([^"]*)"/.exec(open)?.[1] || '').replace(/&quot;/g, '"');
  const variables = extractCssVariables(rootStyle);
  const inner = html.slice(open.length, -'</div>'.length);
  const out = toWechatCompatibleHtml(`<section style="${pickArticleStyle(rootStyle, variables).replace(/"/g, '&quot;')}">${inner}</section>`, { cssVariables: variables });
  return `${out.replace(/<(section|p|table|thead|tbody|tr|h[1-6]|img)([\s>])/g, '\n<$1$2').trim()}\n`;
}

for (const layoutId of Object.keys(LAYOUT_STYLES)) {
  test(`导出快照：${layoutId}`, () => {
    const actual = exportHtml(layoutId);
    const errors = validateWechatHtml(actual).filter((issue) => issue.level === 'error');
    assert.deepEqual(errors, [], `${layoutId} 不应有兼容 ERROR`);
    for (const text of ['导出快照样例', '三级标题', 'a | b', 'A|B', '引用里的代码', '嵌套引用', '子项', '十', '对齐', '适合谁', '图 1：转化漏斗', '样本量', '要点二', '改稿更费时间', '手写的 HTML 段落']) {
      assert.ok(actual.includes(text) || actual.includes(text.replace(/>/g, '&gt;')), `${layoutId} 缺少「${text}」`);
    }
    const file = join(snapshotDir, `export-${layoutId}.html`);
    if (update) {
      mkdirSync(snapshotDir, { recursive: true });
      writeFileSync(file, actual);
      return;
    }
    assert.ok(existsSync(file), `缺少快照 ${file}，运行 UPDATE_SNAPSHOTS=1 npm test 生成`);
    assert.equal(actual, readFileSync(file, 'utf8'), `${layoutId} 的导出结果变了。确认是有意的改动后运行 UPDATE_SNAPSHOTS=1 npm test 更新快照`);
  });
}
