/** 文章库的纯逻辑：标题推断、什么时候存历史版本、版本清理。存储见 libraryStore.ts。 */
import type { ArticleStyle } from './articleStyle';

export interface ArticleMeta {
  author?: string;
  /** 公众号摘要，留空时公众号取正文前 54 字 */
  digest?: string;
  /** 封面图地址（正文里的某张图，或单独上传的：传到 PicGo 图床的链接，图床没连上时是本机 data: 图片） */
  cover?: string;
  /** 封面是单独上传的（不是正文里的图），正文改了也保留 */
  coverUploaded?: boolean;
  /** 封面在公众号永久素材库里的 media_id，封面没换就复用，不再重复上传 */
  coverMediaId?: string;
  /** 那个素材对应的封面（coverKey），用来判断封面换没换 */
  coverMediaKey?: string;
  /** 那个素材属于哪个公众号 */
  coverMediaAppId?: string;
  /** 「阅读原文」链接 */
  sourceUrl?: string;
  openComment?: boolean;
  /** 上次推送到草稿箱得到的 media_id，下次推送覆盖这篇 */
  draftMediaId?: string;
  /** 那篇草稿属于哪个公众号（换了公众号就不能覆盖） */
  draftAppId?: string;
  /** 上次推送的时间 */
  draftPushedAt?: number;
  /** 标为「已定稿」的时间；取消定稿就删掉 */
  finalizedAt?: number;
  /** 这篇自己的排版（见 articleStyle.ts）；老文章没有，第一次打开时记下当时的排版 */
  style?: ArticleStyle;
}

/**
 * 复制一篇文章时带过去的信息：作者、摘要、封面、原文链接这些照搬；
 * 「上次推送到哪篇草稿」不带——否则副本一推就覆盖了原文在草稿箱里的那篇；「已定稿」也不带，副本是新稿。
 */
export function metaForCopy(meta: ArticleMeta): ArticleMeta {
  const { draftMediaId: _id, draftAppId: _app, draftPushedAt: _at, finalizedAt: _final, ...rest } = meta;
  void _id; void _app; void _at; void _final;
  return rest;
}

export interface Article {
  id: string;
  title: string;
  /** 用户手动改过标题，就不再跟着正文第一行变 */
  titleLocked: boolean;
  markdown: string;
  meta: ArticleMeta;
  /** 所在文件夹（见 folders.ts）；没有就在最外层 */
  folderId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ArticleVersion {
  id: string;
  articleId: string;
  markdown: string;
  label: string;
  savedAt: number;
  chars: number;
}

export const UNTITLED = '未命名文章';
/** 每篇最多保留的历史版本 */
export const MAX_VERSIONS = 50;
/** 编辑中每隔多久自动存一个版本 */
export const AUTO_VERSION_INTERVAL = 10 * 60 * 1000;

/** 从正文推断标题：第一个一级标题（去掉「01 |」这类编号），没有就用第一行文字。 */
export function deriveTitle(markdown: string): string {
  // 开头有封面卡片时，用封面上的大标题
  const cover = /<CoverCard\b[^>]*?\btitle=(?:"([^"]*)"|'([^']*)')/i.exec(markdown);
  const firstHeading = markdown.search(/^#\s+\S/m);
  if (cover && (firstHeading < 0 || cover.index < firstHeading)) {
    const title = cleanInline(cover[1] ?? cover[2] ?? '');
    if (title) return clip(title);
  }
  const lines = markdown.split('\n');
  const heading = lines.find((line) => /^#\s+\S/.test(line));
  if (heading) {
    const parts = heading.replace(/^#\s+/, '').split('|').map((part) => part.trim()).filter(Boolean);
    const named = parts.find((part) => !/^(step\s*)?\d+$/i.test(part) && !/^\/\/\//.test(part));
    const title = cleanInline(named ?? parts[0] ?? '');
    if (title) return clip(title);
  }
  const firstText = lines.map((line) => cleanInline(line.replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/, ''))).find((line) => line && !line.startsWith('<'));
  return firstText ? clip(firstText) : UNTITLED;
}

function cleanInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]/g, '')
    .trim();
}

function clip(text: string, max = 40): string {
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
}

export { countChars as countVersionChars } from '../publish/publishChecks';

/** 下载用的文件名：去掉 Windows 不允许的字符 */
export function markdownFileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().replace(/…$/, '');
  return `${safe || UNTITLED}.md`;
}

/**
 * 自动版本：距上个版本超过间隔、并且内容真的变了才存。
 * 只改了一两个字也存（时间到了就存），避免长时间小改动没有任何版本。
 */
export function shouldAutoVersion(markdown: string, last: Pick<ArticleVersion, 'markdown' | 'savedAt'> | undefined, now: number): boolean {
  if (!markdown.trim()) return false;
  if (!last) return true;
  if (last.markdown === markdown) return false;
  return now - last.savedAt >= AUTO_VERSION_INTERVAL;
}

/** 超出上限时删掉最旧的；返回要删除的版本 id。传入的列表按时间从新到旧。 */
export function versionsToPrune(versions: ArticleVersion[], max = MAX_VERSIONS): string[] {
  return versions.slice(max).map((version) => version.id);
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createArticle(markdown: string, now = Date.now()): Article {
  return {
    id: newId('a'),
    title: deriveTitle(markdown),
    titleLocked: false,
    markdown,
    meta: {},
    createdAt: now,
    updatedAt: now,
  };
}

/** 相对时间：刚刚 / 5 分钟前 / 今天 14:20 / 12月1日 09:30 */
export function formatTime(time: number, now = Date.now()): string {
  const diff = now - time;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  const date = new Date(time);
  const today = new Date(now);
  const hm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (date.toDateString() === today.toDateString()) return `今天 ${hm}`;
  const yesterday = new Date(now - 86400000);
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  const md = `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
  return date.getFullYear() === today.getFullYear() ? md : `${date.getFullYear()}年${md}`;
}
