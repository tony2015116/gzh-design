/**
 * 全部数据的备份与恢复：文章（含历史版本）、风格方案、设置、文风、Skill……
 *
 * 用途有两个：平时备份、换电脑；以及将来换桌面框架（比如 Electron → Tauri）时，
 * 新版的数据目录和旧版不同，老用户靠它把数据带过去。
 *
 * 数据在哪：
 * - 文章和历史版本在 IndexedDB（gzh-library 库的 articles / versions 两张表）；
 * - 其余全在 localStorage。这里不逐个列键名，而是整个 localStorage 一起带走：
 *   以后加了新设置也不会漏。
 * - 公众号 AppSecret 由桌面端加密保存在本机，页面读不到，也不该进备份文件，恢复后要重新填。
 *
 * 密钥（AI 接口密钥、PicGo Server 密钥）默认不导出：备份文件可能被转发、放进网盘。
 * 用户勾选后才带上。
 *
 * 从链接导入时存进本机 images/ 文件夹的图片（桌面版），正文用到的会一起放进备份（base64），
 * 恢复时写回 images/，同名文件已存在就不动。
 *
 * 导入的 Skill 的完整文件夹（脚本、模板、图片，桌面版存在应用数据目录）也一起放进备份（base64），
 * 恢复时按 Skill 写回；只有 SKILL.md 和文字资料在 localStorage 里，不带这些的话换电脑后脚本会缺。
 *
 * 这个文件只有纯函数，不碰 IndexedDB / localStorage，方便测试。
 */
import type { Article, ArticleVersion } from '../library/libraryModel';
import { localImageName, localImagesIn } from '../images/localImages';

export const BACKUP_FORMAT = 'luobo-backup';
export const BACKUP_VERSION = 1;

/** 整项都是密钥的 localStorage 键 */
export const SECRET_KEYS = ['openai_api_key'];
/** JSON 值里含密钥字段的键：键名 → 字段名 */
export const SECRET_FIELDS: Record<string, string[]> = {
  picgo_upload_config: ['key'],
  // 切到 Magpie 前自己的那套接口：里面有 API Key
  luobo_own_api_before_magpie: ['apiKey'],
};
/** 列表型的设置：合并时按 id 合并，而不是整个覆盖 */
export const MERGEABLE_LIST_KEYS = ['wechat_custom_style_schemes_v1', 'luobo_imported_skills_v1', 'gzh_library_folders', 'gzh_gallery_v1'];

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  articles: Article[];
  versions: ArticleVersion[];
  /** localStorage 的全部内容 */
  storage: Record<string, string>;
  /** 是否带了密钥 */
  includesSecrets: boolean;
  /** 正文用到的本机 images/ 图片：文件名 → base64 */
  images?: Record<string, string>;
  /** Skill 的完整文件夹：Skill id → 相对路径 → base64 */
  skillFiles?: SkillFilesMap;
}

export type SkillFilesMap = Record<string, Record<string, string>>;

export interface BackupSource {
  articles: Article[];
  versions: ArticleVersion[];
  storage: Record<string, string>;
  images?: Record<string, string>;
  skillFiles?: SkillFilesMap;
}

/** 文章和历史版本里用到的本机 images/ 图片文件名 */
export function referencedImageNames(articles: Array<Pick<Article, 'markdown'>>, versions: Array<Pick<ArticleVersion, 'markdown'>> = []): string[] {
  const names = new Set<string>();
  for (const item of [...articles, ...versions]) {
    for (const ref of localImagesIn(item.markdown || '')) {
      const name = localImageName(ref);
      if (name) names.add(name);
    }
  }
  return [...names];
}

/** 去掉密钥：整项是密钥的删掉，JSON 里的密钥字段清空 */
export function stripSecrets(storage: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(storage)) {
    if (SECRET_KEYS.includes(key)) continue;
    const fields = SECRET_FIELDS[key];
    if (fields) {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === 'object') {
          fields.forEach((field) => { if (field in parsed) parsed[field] = ''; });
          result[key] = JSON.stringify(parsed);
          continue;
        }
      } catch {
        // 不是 JSON 就原样保留
      }
    }
    result[key] = value;
  }
  return result;
}

export function buildBackup(source: BackupSource, options: { includeSecrets: boolean; now?: Date }): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: (options.now ?? new Date()).toISOString(),
    articles: source.articles,
    versions: source.versions,
    storage: options.includeSecrets ? { ...source.storage } : stripSecrets(source.storage),
    includesSecrets: options.includeSecrets,
    ...(source.images && Object.keys(source.images).length ? { images: source.images } : {}),
    ...(source.skillFiles && Object.keys(source.skillFiles).length ? { skillFiles: source.skillFiles } : {}),
  };
}

/** Skill 文件夹里的相对路径只能往下走 */
export function safeSkillPath(path: string): boolean {
  const parts = path.replace(/\\/g, '/').split('/');
  return Boolean(path) && !path.startsWith('/') && !/^[a-z]:/i.test(path) && parts.every((part) => part && part !== '.' && part !== '..');
}

function parseSkillFiles(value: unknown): SkillFilesMap {
  const out: SkillFilesMap = {};
  if (!isObject(value)) return out;
  for (const [id, files] of Object.entries(value)) {
    if (!id || id.length > 200 || !isObject(files)) continue;
    const kept: Record<string, string> = {};
    for (const [path, data] of Object.entries(files)) {
      if (typeof data === 'string' && safeSkillPath(path) && /^[a-z\d+/=]*$/i.test(data)) kept[path] = data;
    }
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

export function backupFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `萝卜排版备份-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 读入备份文件并检查格式；出错时给出能看懂的原因 */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('这不是萝卜的备份文件（不是有效的 JSON）。');
  }
  if (!isObject(data) || data.format !== BACKUP_FORMAT) throw new Error('这不是萝卜的备份文件。');
  if (typeof data.version !== 'number' || data.version > BACKUP_VERSION) {
    throw new Error('这个备份来自更新版本的萝卜，请先把软件升级到最新版再导入。');
  }
  const articles = Array.isArray(data.articles) ? data.articles : [];
  const versions = Array.isArray(data.versions) ? data.versions : [];
  const validArticle = (item: unknown): item is Article =>
    isObject(item) && typeof item.id === 'string' && typeof item.markdown === 'string' && typeof item.updatedAt === 'number';
  const validVersion = (item: unknown): item is ArticleVersion =>
    isObject(item) && typeof item.id === 'string' && typeof item.articleId === 'string';
  const storage: Record<string, string> = {};
  if (isObject(data.storage)) {
    for (const [key, value] of Object.entries(data.storage)) if (typeof value === 'string') storage[key] = value;
  }
  const images: Record<string, string> = {};
  if (isObject(data.images)) {
    for (const [name, value] of Object.entries(data.images)) {
      if (typeof value === 'string' && localImageName(`images/${name}`) === name && /^[a-z\d+/=]+$/i.test(value)) images[name] = value;
    }
  }
  const skillFiles = parseSkillFiles(data.skillFiles);
  return {
    format: BACKUP_FORMAT,
    version: data.version,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    articles: articles.filter(validArticle),
    versions: versions.filter(validVersion),
    storage,
    includesSecrets: data.includesSecrets === true,
    ...(Object.keys(images).length ? { images } : {}),
    ...(Object.keys(skillFiles).length ? { skillFiles } : {}),
  };
}

export type ImportMode = 'merge' | 'replace';

export interface ImportPlan {
  /** 要写入的文章 */
  articles: Article[];
  /** 要写入的历史版本 */
  versions: ArticleVersion[];
  /** replace 模式下要先清空文章库 */
  clearLibrary: boolean;
  /** 要写入 localStorage 的键值 */
  storage: Record<string, string>;
  /** 要写回本机 images/ 的图片（文件名 → base64），已有的同名文件不覆盖 */
  images: Record<string, string>;
  /** 要写回的 Skill 完整文件夹（同一个 Skill 以备份为准） */
  skillFiles: SkillFilesMap;
  summary: { added: number; updated: number; keptLocal: number; settings: number; images: number; skills: number };
}

/** 两个按 id 区分的列表合并：同 id 以 incoming 为准，本地独有的保留 */
export function mergeById(local: string | undefined, incoming: string): string {
  try {
    const a = JSON.parse(local || '[]');
    const b = JSON.parse(incoming);
    if (!Array.isArray(a) || !Array.isArray(b)) return incoming;
    const byId = new Map<string, unknown>();
    [...a, ...b].forEach((item) => { if (isObject(item) && typeof item.id === 'string') byId.set(item.id, item); });
    return JSON.stringify([...byId.values()]);
  } catch {
    return incoming;
  }
}

/**
 * 算出导入要做什么。
 * - merge：同一篇文章保留较新的一份；本地独有的文章保留；方案和 Skill 按 id 合并；其他设置以备份为准。
 *   备份里没带密钥时，不会把本地已有的密钥清掉。
 * - replace：清空文章库，换成备份里的；设置同样以备份为准。
 */
export function planImport(
  backup: BackupFile,
  local: { articles: Article[]; storage: Record<string, string> },
  mode: ImportMode,
): ImportPlan {
  const localById = new Map(local.articles.map((article) => [article.id, article]));
  let added = 0;
  let updated = 0;
  let keptLocal = 0;
  const articles: Article[] = [];
  for (const article of backup.articles) {
    const existing = localById.get(article.id);
    if (mode === 'replace' || !existing) { articles.push(article); if (!existing) added++; else updated++; continue; }
    if (article.updatedAt > existing.updatedAt) { articles.push(article); updated++; } else keptLocal++;
  }
  if (mode === 'replace') { added = backup.articles.length; updated = 0; }

  const storage: Record<string, string> = {};
  for (const [key, value] of Object.entries(backup.storage)) {
    if (mode === 'merge' && MERGEABLE_LIST_KEYS.includes(key)) { storage[key] = mergeById(local.storage[key], value); continue; }
    // 备份没带密钥：保留本地已有的
    const fields = SECRET_FIELDS[key];
    if (!backup.includesSecrets && fields && local.storage[key]) {
      try {
        const incoming = JSON.parse(value);
        const current = JSON.parse(local.storage[key]);
        fields.forEach((field) => { if (!incoming[field] && current?.[field]) incoming[field] = current[field]; });
        storage[key] = JSON.stringify(incoming);
        continue;
      } catch {
        // 解析不了就按备份覆盖
      }
    }
    storage[key] = value;
  }

  return {
    articles,
    versions: backup.versions,
    clearLibrary: mode === 'replace',
    storage,
    images: backup.images ?? {},
    skillFiles: backup.skillFiles ?? {},
    summary: { added, updated, keptLocal, settings: Object.keys(storage).length, images: Object.keys(backup.images ?? {}).length, skills: Object.keys(backup.skillFiles ?? {}).length },
  };
}
