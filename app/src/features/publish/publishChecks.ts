import { isExternalLink } from '../../core/parser';
import { findUnsupportedSyntax, type CodeFence, type TextLine } from './unsupportedSyntax';

export type CheckLevel = 'error' | 'warning' | 'info';

export interface PublishIssue {
  id: string;
  level: CheckLevel;
  title: string;
  detail?: string;
  /** 正文里的第几行（从 1 开始），点问题可以跳过去 */
  line?: number;
}

export interface PublishStats {
  /** 不含空白和 Markdown 符号的字数 */
  chars: number;
  /** 按每分钟 400 字估算，至少 1 分钟 */
  minutes: number;
  images: number;
  externalLinks: number;
}

export interface PublishMeta {
  title?: string;
  author?: string;
  digest?: string;
  /** 外部链接是否已转成文末注释 */
  linkFootnotes?: boolean;
}

export interface PublishReport {
  stats: PublishStats;
  issues: PublishIssue[];
}

/** 公众号后台的限制 */
export const WECHAT_LIMITS = { title: 64, author: 8, digest: 120, contentChars: 20000 };

/**
 * 可能触发《广告法》的用词。普通文章不受广告法约束，但带推广性质的内容会被投诉或限流，
 * 所以只作为提示，不算错误。只收复合词，避免“第一步”“最后”这类正常用法被误报。
 */
export const RISKY_WORDS = [
  '最佳', '最好', '最强', '最优', '最先进', '最便宜', '最低价', '顶级', '极致', '国家级', '世界级',
  '全网第一', '销量第一', '行业第一', '排名第一', '独家', '首选', '唯一', '绝对', '百分之百', '100%',
  '万能', '永久', '根治', '史无前例', '独一无二',
];

const IMAGE_RE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const LINK_RE = /(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const SRC_ATTR_RE = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi;

/** 拆成正文行和代码块（代码里的词和链接不检查）；引用里的代码块也认 */
function splitLines(markdown: string): { lines: TextLine[]; fences: CodeFence[] } {
  const lines: TextLine[] = [];
  const fences: CodeFence[] = [];
  let open: { marker: string; quoted: boolean } | null = null;
  markdown.split('\n').forEach((text, index) => {
    const quoted = /^\s*>/.test(text);
    // 引用结束了，里面没收尾的代码块也跟着结束
    if (open?.quoted && !quoted) open = null;
    const [, marker, info] = text.match(/^\s*(?:>\s?)*\s*(`{3,}|~{3,})(.*)$/) ?? [];
    if (open) {
      // 收尾的围栏要同一种符号、不能更短，后面也不能再有字
      if (marker && marker[0] === open.marker[0] && marker.length >= open.marker.length && !info.trim()) open = null;
      return;
    }
    if (marker && !(marker[0] === '`' && info.includes('`'))) {
      open = { marker, quoted };
      fences.push({ lang: info.trim().split(/[\s{]/)[0].toLowerCase(), number: index + 1 });
      return;
    }
    lines.push({ text, number: index + 1 });
  });
  return { lines, fences };
}

/** 粗略的纯文本：去掉图片、链接地址、HTML 标签和行首的 Markdown 符号 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```\w*/g, ''))
    .replace(IMAGE_RE, '')
    .replace(LINK_RE, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~`|]/g, '');
}

export function countChars(markdown: string): number {
  return plainText(markdown).replace(/\s/g, '').length;
}

type ImageKind = 'embedded' | 'remote-http' | 'remote-https' | 'local' | 'workspace' | 'demo';
function imageKind(src: string): ImageKind {
  // 软件自带的示例图（演示文章里用），不算用户的本机图片
  if (/^\/syntax-demo-[\w-]+\.svg$/.test(src)) return 'demo';
  if (/^data:/i.test(src)) return 'embedded';
  // 从链接导入时存进本机 images/ 文件夹的图（桌面版）
  if (/^(?:\.\/)?images\/[^/\\?#]+$/.test(src.trim())) return 'workspace';
  if (/^https:\/\//i.test(src)) return 'remote-https';
  if (/^http:\/\//i.test(src)) return 'remote-http';
  return 'local';
}

const lineLabel = (line?: number) => (line ? `第 ${line} 行` : '');

export function runPublishChecks(markdown: string, meta: PublishMeta = {}): PublishReport {
  const issues: PublishIssue[] = [];
  const { lines, fences } = splitLines(markdown);
  const chars = countChars(markdown);

  // —— 基本信息 ——
  if (!markdown.trim()) {
    issues.push({ id: 'empty', level: 'error', title: '正文是空的' });
  }
  const title = (meta.title ?? '').trim();
  if (!title) {
    issues.push({ id: 'title-empty', level: 'warning', title: '还没有标题', detail: '在正文开头写一行「# 标题」，或在文章列表里重命名。' });
  } else if ([...title].length > WECHAT_LIMITS.title) {
    issues.push({ id: 'title-long', level: 'error', title: `标题超过 ${WECHAT_LIMITS.title} 字`, detail: `现在 ${[...title].length} 字，公众号后台会拒收。` });
  }
  if (meta.author && [...meta.author.trim()].length > WECHAT_LIMITS.author) {
    issues.push({ id: 'author-long', level: 'error', title: `作者名超过 ${WECHAT_LIMITS.author} 个字`, detail: `现在 ${[...meta.author.trim()].length} 个字。` });
  }
  if (meta.digest && [...meta.digest.trim()].length > WECHAT_LIMITS.digest) {
    issues.push({ id: 'digest-long', level: 'error', title: `摘要超过 ${WECHAT_LIMITS.digest} 字`, detail: `现在 ${[...meta.digest.trim()].length} 字，超出部分会被截掉。` });
  }
  if (chars > WECHAT_LIMITS.contentChars) {
    issues.push({ id: 'content-long', level: 'error', title: `正文超过 ${WECHAT_LIMITS.contentChars.toLocaleString()} 字`, detail: `现在约 ${chars.toLocaleString()} 字，公众号单篇放不下，需要拆成两篇。` });
  }

  // —— 图片 ——
  const images: Array<{ src: string; line: number }> = [];
  for (const { text, number } of lines) {
    for (const match of text.matchAll(IMAGE_RE)) images.push({ src: match[2], line: number });
    for (const match of text.matchAll(SRC_ATTR_RE)) images.push({ src: match[1], line: number });
  }
  const byKind = (kind: ImageKind) => images.filter((image) => imageKind(image.src) === kind);
  const embedded = byKind('embedded');
  const local = byKind('local');
  const workspace = byKind('workspace');
  const insecure = byKind('remote-http');
  if (local.length) {
    issues.push({ id: 'image-local', level: 'error', title: `${local.length} 张图片是本机地址`, detail: '公众号读不到本机文件。请换成网络图片，或者在「文章图片」里更换链接。', line: local[0].line });
  }
  if (workspace.length) {
    issues.push({ id: 'image-workspace', level: 'info', title: `${workspace.length} 张图片存在本机 images 文件夹`, detail: '推草稿箱会自己传到公众号；复制时先传到 PicGo，只换复制出去的那份，正文不改。PicGo 没开时复制前会提示。', line: workspace[0].line });
  }
  if (embedded.length) {
    issues.push({ id: 'image-embedded', level: 'warning', title: `${embedded.length} 张图片嵌在正文里（Base64）`, detail: '复制粘贴到公众号时可能不显示。打开 PicGo 后在「文章图片」里一键上传；推送到草稿箱会自动上传，不受影响。', line: embedded[0].line });
  }
  if (insecure.length) {
    issues.push({ id: 'image-http', level: 'warning', title: `${insecure.length} 张图片用的是 http 链接`, detail: '部分手机会拦截不安全的图片，建议换成 https。', line: insecure[0].line });
  }

  // —— 链接 ——
  const links: Array<{ href: string; line: number }> = [];
  for (const { text, number } of lines) {
    for (const match of text.matchAll(LINK_RE)) links.push({ href: match[2], line: number });
  }
  const external = links.filter((link) => isExternalLink(link.href));
  if (external.length && !meta.linkFootnotes) {
    issues.push({ id: 'links-external', level: 'warning', title: `${external.length} 个外部链接在公众号里点不开`, detail: '可以在预览区「组件 → 外部链接」里改成「转为文末注释」。', line: external[0].line });
  }

  // —— 不会渲染的语法 ——
  for (const syntax of findUnsupportedSyntax(markdown, lines, fences)) issues.push({ ...syntax, level: 'warning' });

  // —— 用词 ——
  const prose = lines.map((line) => ({ ...line, text: line.text.replace(/`[^`]*`/g, '').replace(LINK_RE, '$1').replace(IMAGE_RE, '') }));
  for (const word of RISKY_WORDS) {
    const hits = prose.filter((line) => line.text.includes(word));
    if (!hits.length) continue;
    const count = hits.reduce((sum, line) => sum + line.text.split(word).length - 1, 0);
    issues.push({ id: `word-${word}`, level: 'info', title: `「${word}」出现 ${count} 次`, detail: '带推广性质的文章用这个词，可能违反《广告法》被投诉。普通文章可以忽略。', line: hits[0].number });
  }

  // —— 阅读体验 ——
  const longParagraphs = prose.filter((line) => !/^\s*(#|>|[-*+]\s|\d+\.\s|<|\||!\[)/.test(line.text) && countChars(line.text) > 300);
  if (longParagraphs.length) {
    issues.push({ id: 'paragraph-long', level: 'info', title: `${longParagraphs.length} 段超过 300 字`, detail: '在手机上会占满好几屏，可以拆成两三段。', line: longParagraphs[0].number });
  }
  if (chars > 1500 && !lines.some((line) => /^##\s/.test(line.text))) {
    issues.push({ id: 'no-sections', level: 'info', title: '长文没有小标题', detail: '超过 1500 字的文章，用「## 小标题」分几节，读者更容易扫读。' });
  }

  const order: Record<CheckLevel, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return {
    stats: { chars, minutes: Math.max(1, Math.round(chars / 400)), images: images.length, externalLinks: external.length },
    issues,
  };
}

/** 正文里所有图片的地址（按出现顺序去重），用来选封面 */
export function imageSources(markdown: string): string[] {
  const sources: string[] = [];
  for (const { text } of splitLines(markdown).lines) {
    for (const match of text.matchAll(IMAGE_RE)) sources.push(match[2]);
    for (const match of text.matchAll(SRC_ATTR_RE)) sources.push(match[1]);
  }
  return [...new Set(sources)];
}

export const blockingIssues = (report: PublishReport) => report.issues.filter((issue) => issue.level !== 'info');
export { lineLabel };
