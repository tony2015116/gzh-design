// 从 GitHub 公开仓库导入 Skill。
//
// 认这些写法：
//   owner/repo
//   https://github.com/owner/repo
//   https://github.com/owner/repo/tree/<分支>/<某个 Skill 文件夹>
//   https://github.com/owner/repo/blob/<分支>/<路径>/SKILL.md
//   https://raw.githubusercontent.com/owner/repo/<分支>/<路径>/SKILL.md
//
// 用 GitHub 的公开接口列出仓库文件（匿名每小时 60 次，一次导入用 1～3 次），
// 文件内容从 raw.githubusercontent.com 取（不占这个额度）。两边都允许跨域，网页版也能用。
import { parseSkillMarkdown, type ParsedSkill, type SkillReference } from './skillFormat';
import { MAX_ENTRY_BYTES, TEXT_EXTENSIONS } from './skillZip';
import { saveImportedSkill, type SkillEntry } from './registry';
import { storeSkillFiles, type SkillFileBytes } from './skillFiles';
import { getLocalSkillBridge } from './localSkill';

export interface GithubTarget {
  owner: string;
  repo: string;
  /** 分支和路径连在一起（分支名里可能有 /，要问过 GitHub 才分得开） */
  rest: string;
}

/** 解析出来的一个 Skill：在仓库里的位置 + 读到的内容 */
export interface GithubSkill {
  owner: string;
  repo: string;
  ref: string;
  /** Skill 文件夹（仓库根目录就是空字符串） */
  dir: string;
  skill: ParsedSkill;
  source: string;
  /** 同文件夹下可以带上的文字资料（还没下载） */
  files: Array<{ path: string; size: number }>;
  /** Skill 文件夹里的全部文件（含脚本、模板），桌面版导入时下载给 Agent 用 */
  allFiles: Array<{ path: string; size: number }>;
}

const NAME = /^[A-Za-z0-9_.-]+$/;

export function parseGithubInput(input: string): GithubTarget | null {
  const text = input.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (!text) return null;
  const short = text.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (short) return { owner: short[1], repo: short[2].replace(/\.git$/, ''), rest: '' };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  const [owner, rawRepo, ...rest] = parts;
  if (!owner || !rawRepo || !NAME.test(owner) || !NAME.test(rawRepo)) return null;
  const repo = rawRepo.replace(/\.git$/, '');
  if (url.hostname === 'raw.githubusercontent.com') return { owner, repo, rest: rest.join('/') };
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') return null;
  if (!rest.length) return { owner, repo, rest: '' };
  if (rest[0] !== 'tree' && rest[0] !== 'blob') return null;
  return { owner, repo, rest: rest.slice(1).join('/') };
}

export type FetchLike = (url: string) => Promise<Response>;

interface TreeEntry {
  path: string;
  type: string;
  size?: number;
}

const api = (path: string) => `https://api.github.com/repos/${path}`;
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
export const rawUrl = (owner: string, repo: string, ref: string, path: string) =>
  `https://raw.githubusercontent.com/${owner}/${repo}/${encodePath(ref)}/${encodePath(path)}`;

/** GitHub 匿名额度用完：按出口 IP 算，每小时 60 次，同一网络里别的程序也在用 */
export class GithubRateLimited extends Error {
  constructor() {
    super('GitHub 匿名访问的次数用完了（每小时 60 次），过一会儿再试。');
    this.name = 'GithubRateLimited';
  }
}

/* jsDelivr：GitHub 限流时的备用路线。它镜像公开仓库，列文件、读文件都不占 GitHub 的额度 */
export const jsdelivrListUrl = (owner: string, repo: string, ref: string) =>
  `https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}@${encodeURIComponent(ref)}?structure=flat`;
export const jsdelivrFileUrl = (owner: string, repo: string, ref: string, path: string) =>
  `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${encodePath(ref)}/${encodePath(path)}`;

async function githubError(response: Response, what: string): Promise<Error> {
  if ((response.status === 403 || response.status === 429) && response.headers.get('x-ratelimit-remaining') === '0') {
    return new GithubRateLimited();
  }
  if (response.status === 404) return new Error(`${what}没找到。只支持公开仓库，检查一下链接是否正确。`);
  return new Error(`${what}读取失败（GitHub 返回 ${response.status}）。`);
}

async function getJson<T>(fetcher: FetchLike, url: string, what: string): Promise<T> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch {
    throw new Error('连不上 GitHub，检查一下网络。');
  }
  if (!response.ok) throw await githubError(response, what);
  return response.json() as Promise<T>;
}

async function getText(fetcher: FetchLike, url: string, what: string): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch {
    throw new Error('连不上 GitHub，检查一下网络。');
  }
  if (!response.ok) throw await githubError(response, what);
  return response.text();
}

type Resolved = { ref: string; path: string; tree: TreeEntry[]; truncated: boolean };

/** 分支名可能带 /：从短到长试；没写分支时试 main、master */
function refCandidates(target: GithubTarget, defaults: string[]): Array<{ ref: string; path: string }> {
  if (!target.rest) return defaults.map((ref) => ({ ref, path: '' }));
  const segments = target.rest.split('/');
  const out: Array<{ ref: string; path: string }> = [];
  for (let i = 1; i <= Math.min(segments.length, 4); i += 1) out.push({ ref: segments.slice(0, i).join('/'), path: segments.slice(i).join('/') });
  return out;
}

/** GitHub 限流时从 jsDelivr 拿文件列表 */
async function resolveTreeViaJsdelivr(fetcher: FetchLike, target: GithubTarget): Promise<Resolved> {
  for (const candidate of refCandidates(target, ['main', 'master'])) {
    let response: Response;
    try {
      response = await fetcher(jsdelivrListUrl(target.owner, target.repo, candidate.ref));
    } catch {
      continue;
    }
    if (!response.ok) continue;
    const data = await response.json().catch(() => null) as { files?: Array<{ name?: string; size?: number }> } | null;
    const files = (data?.files ?? []).filter((file) => typeof file.name === 'string');
    if (!files.length) continue;
    return { ...candidate, tree: files.map((file) => ({ path: file.name!.replace(/^\/+/, ''), type: 'blob', size: file.size })), truncated: false };
  }
  throw new Error('GitHub 匿名访问的次数用完了（每小时 60 次，按网络出口算，同一网络里别的程序也在用），备用的 jsDelivr 也没找到这个仓库或分支。过一会儿再试，或者把链接写到具体分支，比如 owner/repo/tree/main/skills/xxx。');
}

/** 文件清单：先问 GitHub；匿名额度用完了就改从 jsDelivr 拿 */
async function resolveTree(fetcher: FetchLike, target: GithubTarget): Promise<Resolved> {
  try {
    return await resolveTreeViaGithub(fetcher, target);
  } catch (error) {
    if (error instanceof GithubRateLimited) return resolveTreeViaJsdelivr(fetcher, target);
    throw error;
  }
}

/** 分支名可能带 /：从短到长试，第一个能拿到文件列表的就是分支 */
async function resolveTreeViaGithub(fetcher: FetchLike, target: GithubTarget): Promise<Resolved> {
  const repo = `${target.owner}/${target.repo}`;
  const candidates: Array<{ ref: string; path: string }> = [];
  if (target.rest) {
    const segments = target.rest.split('/');
    for (let i = 1; i <= Math.min(segments.length, 4); i += 1) {
      candidates.push({ ref: segments.slice(0, i).join('/'), path: segments.slice(i).join('/') });
    }
  } else {
    const info = await getJson<{ default_branch?: string }>(fetcher, api(repo), `仓库 ${repo} `);
    candidates.push({ ref: info.default_branch || 'main', path: '' });
  }
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const data = await getJson<{ tree?: TreeEntry[]; truncated?: boolean }>(
        fetcher,
        api(`${repo}/git/trees/${encodeURIComponent(candidate.ref)}?recursive=1`),
        `仓库 ${repo} 的分支 ${candidate.ref} `,
      );
      return { ...candidate, tree: data.tree ?? [], truncated: Boolean(data.truncated) };
    } catch (error) {
      lastError = error;
      // 次数用完、断网就别再试别的分支名了
      if (error instanceof Error && !error.message.includes('没找到')) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`仓库 ${repo} 没找到。`);
}

const isSkillFile = (path: string) => /(^|\/)SKILL\.md$/i.test(path);
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const under = (path: string, dir: string) => !dir || path === dir || path.startsWith(`${dir}/`);

export const MAX_GITHUB_SKILLS = 50;
const MAX_REFERENCE_FILES = 30;
/** 完整文件夹：最多这么多个文件、单个不超过这么大 */
const MAX_FOLDER_FILES = 300;
const MAX_FOLDER_FILE_BYTES = 16 * 1024 * 1024;

/** 读仓库里的一个文件：先走 raw.githubusercontent.com，读不到再走 jsDelivr 的 CDN */
async function readRepoFile(fetcher: FetchLike, owner: string, repo: string, ref: string, path: string): Promise<string> {
  try {
    return await getText(fetcher, rawUrl(owner, repo, ref, path), `${path} `);
  } catch (error) {
    try {
      return await getText(fetcher, jsdelivrFileUrl(owner, repo, ref, path), `${path} `);
    } catch {
      throw error;
    }
  }
}

/** 找出链接指向位置下的全部 Skill，读好每个 SKILL.md（参考资料等真正导入时再下载） */
export async function findGithubSkills(input: string, fetcher: FetchLike = fetch): Promise<GithubSkill[]> {
  const target = parseGithubInput(input);
  if (!target) throw new Error('认不出这个链接。可以填 owner/repo，或者 GitHub 上仓库、文件夹、SKILL.md 的链接。');
  const { ref, path, tree, truncated } = await resolveTree(fetcher, target);
  // 链接指向 SKILL.md 本身（或文件夹里任何一个文件）时，就用它所在的文件夹
  const blobs = tree.filter((entry) => entry.type === 'blob');
  const scope = blobs.some((entry) => entry.path === path) ? dirOf(path) : path;
  const skillFiles = blobs.filter((entry) => isSkillFile(entry.path) && under(entry.path, scope)).slice(0, MAX_GITHUB_SKILLS);
  if (!skillFiles.length) {
    throw new Error(truncated ? '这个仓库太大，GitHub 没给出完整的文件列表。请直接粘贴某个 Skill 文件夹的链接。' : '这里没有找到 SKILL.md。');
  }
  const skillDirs = skillFiles.map((entry) => dirOf(entry.path));
  const results = await Promise.all(skillFiles.map(async (entry) => {
    const dir = dirOf(entry.path);
    const source = await readRepoFile(fetcher, target.owner, target.repo, ref, entry.path);
    let skill: ParsedSkill;
    try {
      skill = parseSkillMarkdown(source);
    } catch {
      return null;
    }
    // 资料：本文件夹下的文字文件，不含更深一层别的 Skill 的东西
    const files = blobs
      .filter((file) => file.path !== entry.path && under(file.path, dir) && TEXT_EXTENSIONS.test(file.path) && !/(^|\/)(LICEN[CS]E|COPYING|NOTICE)[^/]*$/i.test(file.path) && (file.size ?? 0) <= MAX_ENTRY_BYTES)
      .filter((file) => !skillDirs.some((other) => other !== dir && other.length > dir.length && under(file.path, other)))
      .slice(0, MAX_REFERENCE_FILES)
      .map((file) => ({ path: file.path, size: file.size ?? 0 }));
    const allFiles = blobs
      .filter((file) => under(file.path, dir) && (file.size ?? 0) <= MAX_FOLDER_FILE_BYTES)
      .filter((file) => !file.path.slice(dir ? dir.length + 1 : 0).split('/').some((part) => part.startsWith('.') || part === 'node_modules' || part === '__pycache__'))
      .filter((file) => !skillDirs.some((other) => other !== dir && other.length > dir.length && under(file.path, other)))
      .slice(0, MAX_FOLDER_FILES)
      .map((file) => ({ path: file.path, size: file.size ?? 0 }));
    return { owner: target.owner, repo: target.repo, ref, dir, skill, source, files, allFiles } satisfies GithubSkill;
  }));
  const found = results.filter((item): item is GithubSkill => item !== null);
  if (!found.length) throw new Error('找到了 SKILL.md，但格式不对（开头要有 name 和 description）。');
  return found.sort((a, b) => a.skill.displayName.localeCompare(b.skill.displayName));
}

/** 下载这个 Skill 的参考资料 */
export async function fetchGithubReferences(item: GithubSkill, fetcher: FetchLike = fetch): Promise<SkillReference[]> {
  const prefix = item.dir ? `${item.dir}/` : '';
  const references = await Promise.all(item.files.map(async (file) => ({
    path: file.path.slice(prefix.length),
    text: await readRepoFile(fetcher, item.owner, item.repo, item.ref, file.path),
  })));
  return references.sort((a, b) => a.path.localeCompare(b.path));
}

async function getBytes(fetcher: FetchLike, url: string, what: string): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch {
    throw new Error('连不上 GitHub，检查一下网络。');
  }
  if (!response.ok) throw await githubError(response, what);
  return new Uint8Array(await response.arrayBuffer());
}

/** 下载 Skill 文件夹里的全部文件（脚本、模板、图片……）；先 raw，读不到再走 jsDelivr */
export async function fetchGithubFolder(item: GithubSkill, fetcher: FetchLike = fetch): Promise<SkillFileBytes[]> {
  const prefix = item.dir ? `${item.dir}/` : '';
  const out: SkillFileBytes[] = [];
  for (const file of item.allFiles) {
    let data: Uint8Array;
    try {
      data = await getBytes(fetcher, rawUrl(item.owner, item.repo, item.ref, file.path), `${file.path} `);
    } catch {
      try { data = await getBytes(fetcher, jsdelivrFileUrl(item.owner, item.repo, item.ref, file.path), `${file.path} `); } catch { continue; }
    }
    out.push({ path: file.path.slice(prefix.length), data });
  }
  return out;
}

/** 记下来源，以后可以「从 GitHub 更新」 */
export function githubOrigin(item: Pick<GithubSkill, 'owner' | 'repo' | 'ref' | 'dir'>): string {
  return `https://github.com/${item.owner}/${item.repo}/tree/${item.ref}${item.dir ? `/${item.dir}` : ''}`;
}

/** 导入选中的几个（带上参考资料），返回导入后的条目 */
export async function importGithubSkills(
  items: GithubSkill[],
  fetcher: FetchLike = fetch,
  store: ((id: string, files: SkillFileBytes[]) => Promise<unknown>) | null = getLocalSkillBridge()?.putFiles ? storeSkillFiles : null,
): Promise<SkillEntry[]> {
  const entries: SkillEntry[] = [];
  for (const item of items) {
    const references = await fetchGithubReferences(item, fetcher);
    const label = `${item.owner}/${item.repo}${item.dir ? `/${item.dir}` : ''}`;
    const entry = saveImportedSkill(item.source, references, label, githubOrigin(item));
    // 桌面版：整个文件夹（含脚本）另存一份，Agent 运行时用；下载失败不影响文字部分
    if (store) await store(entry.id, await fetchGithubFolder(item, fetcher));
    entries.push(entry);
  }
  return entries;
}

/** 按记下的来源重新拉一遍 */
export async function updateGithubSkill(
  entry: Pick<SkillEntry, 'origin' | 'skill'>,
  fetcher: FetchLike = fetch,
  store: ((id: string, files: SkillFileBytes[]) => Promise<unknown>) | null = getLocalSkillBridge()?.putFiles ? storeSkillFiles : null,
): Promise<SkillEntry> {
  if (!entry.origin) throw new Error('这个 Skill 不是从 GitHub 导入的。');
  const found = await findGithubSkills(entry.origin, fetcher);
  const match = found.find((item) => githubOrigin(item) === entry.origin)
    ?? found.find((item) => item.skill.name === entry.skill.name)
    ?? (found.length === 1 ? found[0] : undefined);
  if (!match) throw new Error('原来的位置找不到这个 Skill 了，可能被移走或改名。');
  const [updated] = await importGithubSkills([match], fetcher, store);
  return updated;
}
