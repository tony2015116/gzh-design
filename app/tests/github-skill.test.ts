import test from 'node:test';
import assert from 'node:assert/strict';
import { findGithubSkills, githubOrigin, importGithubSkills, parseGithubInput, rawUrl, updateGithubSkill, type FetchLike } from '../src/skills/githubSkill';
import { listSkills, setImportedSkillOutput } from '../src/skills/registry';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  },
});

const skillMd = (name: string, body = '按要求改写。') => `---\nname: ${name}\ndescription: ${name} 的简介\n---\n\n${body}\n`;

/** 假 GitHub：一个仓库，分支 main 和 feature/x */
function fakeGithub(files: Record<string, string>, opts: { branches?: string[]; rateLimited?: boolean; apiLimitedOnly?: boolean; rawDown?: boolean } = {}) {
  const calls: string[] = [];
  const branches = opts.branches ?? ['main'];
  const fetcher: FetchLike = async (url) => {
    calls.push(url);
    if (opts.rateLimited && (!opts.apiLimitedOnly || url.startsWith('https://api.github.com/'))) return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
    // jsDelivr：文件清单和 CDN
    const list = url.match(/^https:\/\/data\.jsdelivr\.com\/v1\/packages\/gh\/acme\/skills@([^?]+)\?structure=flat$/);
    if (list) {
      if (!branches.includes(decodeURIComponent(list[1]))) return new Response('{}', { status: 404 });
      return Response.json({ files: Object.entries(files).map(([path, text]) => ({ name: `/${path}`, size: text.length })) });
    }
    const cdn = url.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/acme\/skills@([^/]+)\/(.+)$/);
    if (cdn) {
      const path = cdn[2].split('/').map(decodeURIComponent).join('/');
      return path in files ? new Response(files[path]) : new Response('not found', { status: 404 });
    }
    if (opts.rawDown && url.startsWith('https://raw.githubusercontent.com/')) throw new TypeError('network');
    if (url === 'https://api.github.com/repos/acme/skills') return Response.json({ default_branch: 'main' });
    const tree = url.match(/^https:\/\/api\.github\.com\/repos\/acme\/skills\/git\/trees\/([^?]+)\?recursive=1$/);
    if (tree) {
      const ref = decodeURIComponent(tree[1]);
      if (!branches.includes(ref)) return new Response('{}', { status: 404 });
      return Response.json({ tree: Object.entries(files).map(([path, text]) => ({ path, type: 'blob', size: text.length })), truncated: false });
    }
    const raw = url.match(/^https:\/\/raw\.githubusercontent\.com\/acme\/skills\/(.+)$/);
    if (raw) {
      for (const ref of branches) {
        const prefix = `${ref.split('/').map(encodeURIComponent).join('/')}/`;
        if (raw[1].startsWith(prefix)) {
          const path = raw[1].slice(prefix.length).split('/').map(decodeURIComponent).join('/');
          if (path in files) return new Response(files[path]);
        }
      }
    }
    return new Response('not found', { status: 404 });
  };
  return { fetcher, calls };
}

test('GitHub 地址：认 owner/repo、仓库、文件夹、SKILL.md、raw 链接，别的不认', () => {
  assert.deepEqual(parseGithubInput('acme/skills'), { owner: 'acme', repo: 'skills', rest: '' });
  assert.deepEqual(parseGithubInput('https://github.com/acme/skills.git'), { owner: 'acme', repo: 'skills', rest: '' });
  assert.deepEqual(parseGithubInput('github.com/acme/skills/tree/main/skills/title/'), { owner: 'acme', repo: 'skills', rest: 'main/skills/title' });
  assert.deepEqual(parseGithubInput('https://github.com/acme/skills/blob/main/skills/title/SKILL.md?plain=1'), { owner: 'acme', repo: 'skills', rest: 'main/skills/title/SKILL.md' });
  assert.deepEqual(parseGithubInput('https://raw.githubusercontent.com/acme/skills/main/SKILL.md'), { owner: 'acme', repo: 'skills', rest: 'main/SKILL.md' });
  assert.equal(parseGithubInput('https://gitlab.com/acme/skills'), null);
  assert.equal(parseGithubInput('https://github.com/acme/skills/issues/3'), null);
  assert.equal(parseGithubInput('随便写点'), null);
  assert.equal(rawUrl('a', 'b', 'feature/x', 'dir/写 标题/SKILL.md'), 'https://raw.githubusercontent.com/a/b/feature/x/dir/%E5%86%99%20%E6%A0%87%E9%A2%98/SKILL.md');
});

const REPO = {
  'README.md': '# 仓库说明',
  'skills/title/SKILL.md': skillMd('title-writer'),
  'skills/title/references/examples.md': '好标题的例子',
  'skills/title/script.py': 'print(1)',
  'skills/title/LICENSE.txt': 'MIT',
  'skills/summary/SKILL.md': skillMd('summary'),
  'skills/summary/nested/SKILL.md': skillMd('nested'),
  'skills/summary/nested/notes.md': '只属于 nested',
  'skills/broken/SKILL.md': '没有 frontmatter',
};

test('整个仓库：列出所有 Skill，资料只算自己文件夹的、跳过格式不对的', async () => {
  const { fetcher } = fakeGithub(REPO);
  const found = await findGithubSkills('acme/skills', fetcher);
  assert.deepEqual(found.map((item) => item.skill.name).sort(), ['nested', 'summary', 'title-writer']);
  const title = found.find((item) => item.skill.name === 'title-writer')!;
  assert.equal(title.dir, 'skills/title');
  assert.deepEqual(title.files.map((file) => file.path), ['skills/title/references/examples.md'], '.py 和许可证不带');
  const summary = found.find((item) => item.skill.name === 'summary')!;
  assert.deepEqual(summary.files, [], '更深一层别的 Skill 的资料不算进来');
});

test('指向某个 SKILL.md 或文件夹：只要那一个；分支名带 / 也能分开', async () => {
  const { fetcher } = fakeGithub(REPO, { branches: ['feature/x'] });
  const one = await findGithubSkills('https://github.com/acme/skills/blob/feature/x/skills/title/SKILL.md', fetcher);
  assert.deepEqual(one.map((item) => [item.skill.name, item.ref, item.dir]), [['title-writer', 'feature/x', 'skills/title']]);
  const folder = await findGithubSkills('https://github.com/acme/skills/tree/feature/x/skills/summary', fetcher);
  assert.deepEqual(folder.map((item) => item.skill.name).sort(), ['nested', 'summary']);
});

test('找不到、次数用完：说人话', async () => {
  await assert.rejects(findGithubSkills('acme/skills', fakeGithub({ 'README.md': 'x' }).fetcher), /没有找到 SKILL\.md/);
  await assert.rejects(findGithubSkills('acme/skills', fakeGithub(REPO, { rateLimited: true }).fetcher), /次数用完/);
  await assert.rejects(findGithubSkills('https://github.com/acme/skills/tree/dev/x', fakeGithub(REPO).fetcher), /没找到/);
  await assert.rejects(findGithubSkills('not a link', fakeGithub(REPO).fetcher), /认不出/);
});

test('导入带上资料、记下来源；更新时拉新内容，保留作者选过的结果形式', async () => {
  store.clear();
  const files = { ...REPO };
  const github = fakeGithub(files);
  const [title] = (await findGithubSkills('acme/skills/', github.fetcher)).filter((item) => item.skill.name === 'title-writer');
  const [entry] = await importGithubSkills([title], github.fetcher);
  assert.equal(entry.origin, 'https://github.com/acme/skills/tree/main/skills/title');
  assert.equal(entry.fileName, 'acme/skills/skills/title');
  assert.deepEqual(entry.references, [{ path: 'references/examples.md', text: '好标题的例子' }]);
  setImportedSkillOutput(entry.id, 'rewrite');

  files['skills/title/SKILL.md'] = skillMd('title-writer', '新版说明。');
  const updated = await updateGithubSkill(entry, fakeGithub(files).fetcher);
  assert.match(updated.skill.body, /新版说明/);
  assert.equal(updated.output, 'rewrite', '作者选过的类型不丢');
  assert.equal(listSkills().length, 1, '同名覆盖，不会多出一个');
  assert.equal(githubOrigin({ owner: 'a', repo: 'b', ref: 'main', dir: '' }), 'https://github.com/a/b/tree/main');
});

test('GitHub 匿名额度用完时改走 jsDelivr：列文件、读文件都不占 GitHub 的额度', async () => {
  const github = fakeGithub(REPO, { rateLimited: true, apiLimitedOnly: true });
  const found = await findGithubSkills('acme/skills', github.fetcher);
  assert.deepEqual(found.map((item) => item.skill.name).sort(), ['nested', 'summary', 'title-writer']);
  assert.ok(github.calls.some((url) => url.startsWith('https://data.jsdelivr.com/v1/packages/gh/acme/skills@main')));
  // 指定了分支和文件夹的链接也行
  const one = await findGithubSkills('https://github.com/acme/skills/tree/main/skills/title', fakeGithub(REPO, { rateLimited: true, apiLimitedOnly: true }).fetcher);
  assert.deepEqual(one.map((item) => item.skill.name), ['title-writer']);
  // raw 地址连不上时，文件内容改从 jsDelivr 的 CDN 读
  const cdnOnly = fakeGithub(REPO, { rawDown: true });
  assert.equal((await findGithubSkills('acme/skills', cdnOnly.fetcher)).length, 3);
  assert.ok(cdnOnly.calls.some((url) => url.startsWith('https://cdn.jsdelivr.net/gh/acme/skills@main/')));
});

test('桌面版从 GitHub 导入：整个 Skill 文件夹（含脚本）一起下载保存，不含别的 Skill 和隐藏文件', async () => {
  const github = fakeGithub({ ...REPO, 'skills/title/.DS_Store': 'x', 'skills/title/assets/logo.png': 'PNG' });
  const found = await findGithubSkills('acme/skills', github.fetcher);
  const title = found.find((item) => item.skill.name === 'title-writer')!;
  assert.deepEqual(title.allFiles.map((file) => file.path).sort(), [
    'skills/title/LICENSE.txt', 'skills/title/SKILL.md', 'skills/title/assets/logo.png', 'skills/title/references/examples.md', 'skills/title/script.py',
  ]);
  const summary = found.find((item) => item.skill.name === 'summary')!;
  assert.deepEqual(summary.allFiles.map((file) => file.path), ['skills/summary/SKILL.md'], '更深一层的 nested 是另一个 Skill');

  const stored: Array<{ id: string; paths: string[]; script: string }> = [];
  await importGithubSkills([title], github.fetcher, async (id, files) => {
    stored.push({ id, paths: files.map((file) => file.path).sort(), script: new TextDecoder().decode(files.find((file) => file.path === 'script.py')!.data) });
  });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, 'imported:title-writer');
  assert.deepEqual(stored[0].paths, ['LICENSE.txt', 'SKILL.md', 'assets/logo.png', 'references/examples.md', 'script.py']);
  assert.equal(stored[0].script, 'print(1)');
});
