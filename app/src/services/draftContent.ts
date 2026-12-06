/**
 * 推送草稿前对正文 HTML 做最后一遍清洗。
 *
 * 草稿箱接口对 content 比浏览器严格得多，不喜欢的东西一律回 45166「内容不合法」，
 * 不说是哪里。这里把已知会踩到的写法规整掉，并按公众号的口径报告正文大小，
 * 真出错时至少知道正文有多大，而不是瞎猜。
 */

/** 公众号对正文的上限：2 万字符以内、1MB 以内 */
export const MAX_CONTENT_CHARS = 20000;
export const MAX_CONTENT_BYTES = 1024 * 1024;

/**
 * style 属性里的单引号转成 &#39;。
 * 字体栈常写成 `'PingFang SC', serif`，浏览器里完全合法，但社区里 45166 的报告反复指向
 * 正文 HTML 里的引号处理。单引号对渲染没有任何影响，换成实体是零成本排除这个变量。
 */
export function normalizeStyleQuotes(html: string): string {
  return html.replace(/style="([^"]*)"/g, (_match, value: string) => `style="${value.replace(/'/g, '&#39;')}"`);
}

/**
 * 页内锚点和 javascript: 链接只留文字。
 * 公众号正文里 <a href="#xxx"> 点不动，草稿接口还会因此回 45166。
 */
export function unwrapUnsupportedLinks(html: string): string {
  return html.replace(
    /<a\b[^>]*\bhref\s*=\s*"(?:#|javascript:)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
    '$1',
  );
}

/** 去掉预览专用的属性（滚动锚点、data-*），公众号会原样保留这些属性 */
export function stripPreviewAttributes(html: string): string {
  return html
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, '')
    // 只动标签内部，正文里恰好写着 data-xxx 的文字不受影响
    .replace(/<[a-zA-Z][^>]*>/g, (tag) => tag.replace(/\sdata-[\w-]+(?:="[^"]*")?/g, ''));
}

/** 按公众号的口径统计正文大小（字符数和 UTF-8 字节数） */
export function contentSize(html: string): { chars: number; bytes: number } {
  return { chars: html.length, bytes: new TextEncoder().encode(html).length };
}

export function prepareDraftContent(html: string): { content: string; chars: number; bytes: number } {
  const content = normalizeStyleQuotes(unwrapUnsupportedLinks(stripPreviewAttributes(html)));
  return { content, ...contentSize(content) };
}

/** 草稿接口报错时补一句正文大小，方便判断是不是超限 */
export function describeContentSize(size: { chars: number; bytes: number }): string {
  const kb = (size.bytes / 1024).toFixed(0);
  return `正文排版后约 ${size.chars.toLocaleString()} 字符、${kb} KB（上限 1024 KB）`;
}
