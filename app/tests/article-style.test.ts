import test from 'node:test';
import assert from 'node:assert/strict';
import { articleStyleColor, articleStyleKey, articleStyleLabel, normalizeArticleStyle, takeArticleStyleTip } from '../src/features/library/articleStyle';
import type { ArticleStyle } from '../src/features/library/articleStyle';
import { metaForCopy } from '../src/features/library/libraryModel';
import { STYLE_SCHEMES } from '../src/core/styleScheme';
import { THEMES, customThemeId } from '../src/core/theme';

const scheme = STYLE_SCHEMES[0];
const style = (patch: Partial<ArticleStyle> = {}): ArticleStyle => ({
  selection: {
    themeId: scheme.themeId,
    layoutId: scheme.layoutId,
    imageStyleId: scheme.imageStyleId,
    emphasis: scheme.emphasis,
    typography: scheme.typography,
    componentStyle: scheme.componentStyle,
  },
  density: 'standard',
  linkFootnotes: true,
  ...patch,
});

test('文章排版：坏数据当作没定排版；缺的密度、脚注补默认值', () => {
  assert.equal(normalizeArticleStyle(undefined), null);
  assert.equal(normalizeArticleStyle('swiss'), null);
  assert.equal(normalizeArticleStyle({ selection: 1 }), null);
  const loose = normalizeArticleStyle({ selection: style().selection, density: 'huge' });
  assert.ok(loose);
  assert.equal(loose.density, 'standard');
  assert.equal(loose.linkFootnotes, true);
  assert.equal(normalizeArticleStyle({ ...style(), linkFootnotes: false })?.linkFootnotes, false);
});

test('文章排版：比较时不看字段顺序，密度、脚注、主题色不同就算不同', () => {
  const a = style();
  const reordered = JSON.parse(JSON.stringify({ linkFootnotes: true, density: 'standard', selection: { ...a.selection } }));
  assert.equal(articleStyleKey(reordered), articleStyleKey(a));
  assert.notEqual(articleStyleKey(style({ density: 'roomy' })), articleStyleKey(a));
  assert.notEqual(articleStyleKey(style({ linkFootnotes: false })), articleStyleKey(a));
  const otherTheme = Object.keys(THEMES).find((id) => id !== a.selection.themeId)!;
  assert.notEqual(articleStyleKey(style({ selection: { ...a.selection, themeId: otherTheme } })), articleStyleKey(a));
  assert.equal(articleStyleKey(null), '');
});

test('文章排版：名字是「版式 · 颜色」；自定义颜色删掉了也能显示', () => {
  const a = style({ selection: { ...style().selection, layoutId: 'swiss', themeId: Object.keys(THEMES)[0] } });
  assert.equal(articleStyleLabel(a), `瑞士报刊 · ${THEMES[Object.keys(THEMES)[0]].name}`);
  assert.equal(articleStyleColor(a), THEMES[Object.keys(THEMES)[0]].primary);
  const custom = style({ selection: { ...a.selection, themeId: customThemeId('#9a6b63') } });
  assert.equal(articleStyleLabel(custom), '瑞士报刊 · #9A6B63');
  assert.equal(articleStyleLabel(undefined), '还没定排版');
});

test('文章排版：复制文章时排版跟着带过去', () => {
  const s = style();
  assert.deepEqual(metaForCopy({ author: 'a', style: s, finalizedAt: 1 }), { author: 'a', style: s });
});

test('文章排版：「现在每篇记住自己的排版」只提示一次', () => {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  assert.equal(takeArticleStyleTip(storage), true);
  assert.equal(takeArticleStyleTip(storage), false);
});

test('文章排版：桌面工作区里只改排版不重写 .md 文件，重新打开还在', async () => {
  const { FakeDisk } = await import('./fakeWorkspace');
  const { WorkspaceLibrary } = await import('../src/features/workspace/workspaceLibrary');
  const { createArticle } = await import('../src/features/library/libraryModel');
  const disk = new FakeDisk();
  const library = new WorkspaceLibrary(disk.bridge());
  await library.open('/ws');
  const article = createArticle('# 河边的小店\n\n正文');
  await library.putArticle(article);
  const stored = (await library.getArticle(article.id))!;
  const path = [...disk.files.keys()].find((p) => p.endsWith('.md'))!;
  const before = disk.files.get(path)!;
  const s = style({ density: 'roomy' });
  await library.putArticle({ ...stored, meta: { ...stored.meta, style: s } });
  const after = disk.files.get(path)!;
  assert.equal(after.mtime, before.mtime, '.md 文件没被重写');
  assert.equal(after.content, before.content);
  const reopened = new WorkspaceLibrary(disk.bridge());
  await reopened.open('/ws');
  assert.equal(articleStyleKey((await reopened.getArticle(article.id))?.meta.style), articleStyleKey(s));
});
