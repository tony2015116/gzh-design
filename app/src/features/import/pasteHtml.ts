import { htmlToMarkdown } from './importFromUrl';

// 网页、公众号、文档里复制的内容才有这些结构标签；代码编辑器（VS Code 等）复制出来的只有 div/span，原样粘纯文本更对
const STRUCTURE_TAG = /<(h[1-6]|strong|b|em|i|a|img|ul|ol|li|table|blockquote)[\s>]/i;
// 纯文本已经是 Markdown（从 Typora、别的 Markdown 编辑器复制）：保留源码，不要再转一遍
const LOOKS_LIKE_MARKDOWN = /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```)|\*\*[^*\n]+\*\*|!?\[[^\]\n]*\]\([^)\n]+\)/m;

/**
 * 粘贴进编辑器的富文本要不要转成 Markdown；要转就返回转换结果，不转返回 null（交给编辑器按纯文本粘贴）。
 * 想粘纯文本时用 Ctrl/Cmd+Shift+V，浏览器只给纯文本，不会走到这里。
 */
export function richPasteToMarkdown(html: string, plain: string): string | null {
  if (!html.trim() || !STRUCTURE_TAG.test(html)) return null;
  if (LOOKS_LIKE_MARKDOWN.test(plain)) return null;
  const markdown = htmlToMarkdown(html).trim();
  return markdown || null;
}
