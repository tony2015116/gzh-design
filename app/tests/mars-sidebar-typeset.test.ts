import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, canMoveFolder, createFolder, formatCount, loadFolders, removeFolder, saveFolders, uniqueFolderName, type Folder } from '../src/features/library/folders';
import type { Article } from '../src/features/library/libraryModel';
import { applyDensity } from '../src/core/density';
import { createCustomTheme, customThemeId, getTheme, isCustomThemeId, normalizeHex } from '../src/core/theme';
import { DEFAULT_TYPOGRAPHY_CONFIG } from '../src/core/typography';
import { parseImportedStyleSchemes } from '../src/core/styleScheme';
import { themeIdForColor } from '../src/features/import/schemeSniff';

const article = (id: string, title: string, updatedAt: number, folderId?: string): Article => ({
  id, title, titleLocked: false, markdown: `# ${title}\n\n正文`, meta: {}, createdAt: 0, updatedAt, ...(folderId ? { folderId } : {}),
});
const folder = (id: string, name: string, parentId?: string): Folder => ({ id, name, parentId, createdAt: 0 });

test('folder names stay unique within one level', () => {
  assert.equal(uniqueFolderName('新建文件夹', []), '新建文件夹');
  assert.equal(uniqueFolderName('新建文件夹', ['新建文件夹', '新建文件夹 2']), '新建文件夹 3');
  const folders = [folder('a', '新建文件夹'), folder('b', '新建文件夹', 'a')];
  assert.equal(createFolder(folders).name, '新建文件夹 2', '同一层重名才加序号');
  assert.equal(createFolder(folders, 'a').name, '新建文件夹 2');
  assert.equal(createFolder(folders, 'missing').parentId, undefined, '父文件夹不存在就放最外层');
});

test('tree lists folders first, then articles newest first, and only expands open folders', () => {
  const folders = [folder('f2', '乙'), folder('f1', '甲'), folder('sub', '子', 'f1')];
  const articles = [article('x', '最外层旧', 1), article('y', '最外层新', 5), article('z', '甲里的', 3, 'f1'), article('w', '子里的', 2, 'sub'), article('lost', '孤儿', 4, 'gone')];
  const closed = buildTree(folders, articles, new Set());
  assert.deepEqual(closed.map((row) => row.kind === 'folder' ? `F:${row.folder.name}:${row.count}` : `A:${row.article.title}`),
    ['F:甲:2', 'F:乙:0', 'A:最外层新', 'A:孤儿', 'A:最外层旧'], '按拼音排文件夹；找不到文件夹的文章放最外层');
  const open = buildTree(folders, articles, new Set(['f1', 'sub']));
  assert.deepEqual(open.map((row) => `${row.depth}:${row.kind === 'folder' ? row.folder.name : row.article.title}`),
    ['0:甲', '1:子', '2:子里的', '1:甲里的', '0:乙', '0:最外层新', '0:孤儿', '0:最外层旧']);
  const found = buildTree(folders, articles, new Set(), '子里');
  assert.deepEqual(found.map((row) => row.kind === 'folder' ? row.folder.name : row.article.title), ['甲', '子', '子里的'], '搜索时自动展开、隐藏空文件夹');
});

test('folders cannot move into themselves; deleting one moves its contents up a level', () => {
  const folders = [folder('a', 'A'), folder('b', 'B', 'a'), folder('c', 'C', 'b')];
  assert.equal(canMoveFolder(folders, 'a', 'c'), false);
  assert.equal(canMoveFolder(folders, 'a', 'a'), false);
  assert.equal(canMoveFolder(folders, 'c', 'a'), true);
  assert.equal(canMoveFolder(folders, 'b', undefined), true);
  const { folders: next, moves } = removeFolder(folders, [{ id: '1', folderId: 'b' }, { id: '2', folderId: 'a' }], 'b');
  assert.deepEqual(next.map((item) => [item.id, item.parentId]), [['a', undefined], ['c', 'a']]);
  assert.deepEqual(moves, [{ id: '1', folderId: 'a' }]);
});

test('folders survive a round trip through storage and ignore junk', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
  saveFolders([folder('a', 'A'), folder('b', 'B', 'a')], storage);
  assert.deepEqual(loadFolders(storage).map((item) => item.id), ['a', 'b']);
  store.set('gzh_library_folders', '[{"id":1},{"id":"ok","name":"好"},null]');
  assert.deepEqual(loadFolders(storage).map((item) => item.name), ['好']);
  store.set('gzh_library_folders', '{oops');
  assert.deepEqual(loadFolders(storage), []);
});

test('word counts read like Mars: 873 字 / 2.7k 字', () => {
  assert.equal(formatCount('一'.repeat(873)), '873 字');
  assert.equal(formatCount('一'.repeat(2700)), '2.7k 字');
  assert.equal(formatCount('一'.repeat(12345)), '12k 字');
});

test('density scales body size, leading and spacing; standard is untouched', () => {
  const base = { ...DEFAULT_TYPOGRAPHY_CONFIG, bodySize: 15, lineHeight: 1.9, paragraphSpacing: 16 };
  assert.equal(applyDensity(base, 'standard'), base);
  const compact = applyDensity(base, 'compact');
  const roomy = applyDensity(base, 'roomy');
  assert.ok(compact.bodySize < 15 && compact.lineHeight < 1.9 && compact.paragraphSpacing < 16);
  assert.ok(roomy.bodySize > 15 && roomy.lineHeight > 1.9 && roomy.paragraphSpacing > 16);
  assert.equal(compact.fontFamilyId, base.fontFamilyId);
  assert.equal(compact.contentPaddingX, base.contentPaddingX, '边距不跟着变');
});

test('any colour can be a theme, and schemes keep it', () => {
  assert.equal(normalizeHex('8b5e3c'), '#8B5E3C');
  assert.equal(normalizeHex('#12345'), null);
  const theme = createCustomTheme('#8b5e3c');
  assert.equal(theme.id, 'custom-8B5E3C');
  assert.ok(isCustomThemeId(theme.id));
  assert.equal(getTheme(theme.id)?.primary, '#8B5E3C');
  assert.equal(getTheme('emerald')?.name, '翠绿');
  assert.equal(getTheme('custom-zzz'), undefined);
  assert.match(theme.highlight, /^#[0-9A-F]{6}$/);
  const [scheme] = parseImportedStyleSchemes(JSON.stringify([{ name: '棕色', themeId: theme.id, layoutId: 'minimalist' }]));
  assert.equal(scheme.themeId, 'custom-8B5E3C', '自定义主题色导入后保留');
  assert.equal(scheme.preview.accent, '#8B5E3C');
});

test('sniffed accent keeps a preset when it is one, otherwise uses the exact colour', () => {
  assert.equal(themeIdForColor('#2563EB'), 'ocean');
  assert.equal(themeIdForColor('#2663EA'), 'ocean', '几乎一样也算');
  assert.equal(themeIdForColor('#8B5E3C'), customThemeId('#8B5E3C'));
});
