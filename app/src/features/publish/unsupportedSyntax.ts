/**
 * 找出萝卜还不会渲染、会按原样文字出现在公众号里的 Markdown 扩展语法。
 * 只收「确定会露出符号」的写法；拿不准的（比如单独的 ~ 和 ^）不报，免得误伤正文。
 */

export interface TextLine {
  text: string;
  number: number;
}

export interface CodeFence {
  /** 围栏后面写的语言，小写 */
  lang: string;
  number: number;
}

export interface UnsupportedSyntax {
  id: string;
  title: string;
  detail: string;
  /** 第一次出现在第几行 */
  line: number;
}

const DIAGRAM_LANGS = new Set(['mermaid', 'plantuml', 'puml', 'flowchart', 'flow', 'sequence', 'graphviz', 'dot']);

/** 遮掉行内代码、转义字符、链接和图片地址、HTML 标签、裸网址：这些地方的 $、== 不是扩展语法 */
function maskLiterals(text: string): string {
  return text
    .replace(/(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g, ' ')
    .replace(/\\[$=[\]!]/g, ' ')
    .replace(/\]\([^)]*\)/g, ']()')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/https?:\/\/[^\s<>，。；）]+/gi, ' ');
}

/** 「$5 到 $10」是价格，「$x$」「$a^2$」才是公式 */
function countInlineMath(text: string): number {
  let count = 0;
  for (const [, body] of text.matchAll(/(?<![\w$])\$(?=[^\s$])([^$]*[^\s$]|[^\s$])\$(?![\w$])/g)) {
    if (/^[a-z]$/i.test(body) || /\\[a-z]+/i.test(body)) count += 1;
    else if (!/[\u4e00-\u9fff]/.test(body) && /[\^_={}<>]|[\w)]\s*[+\-*/]\s*[\w(]/.test(body)) count += 1;
  }
  return count;
}

function countHighlight(text: string): number {
  let count = 0;
  for (const match of text.matchAll(/(?<!=)==(?=[^\s=])([^=]*[^\s=])==(?!=)/g)) {
    // a==b==c 是比较，不是高亮
    const before = text[match.index - 1] ?? '';
    const after = text[match.index + match[0].length] ?? '';
    if (!(/\w/.test(before) && /\w/.test(after))) count += 1;
  }
  return count;
}

const matches = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length;

/** 文件最开头、用 --- 包起来的属性区（Obsidian、Hexo 等会写） */
function hasFrontMatter(markdown: string): boolean {
  const block = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)?.[1];
  return Boolean(block && /^[\w-]+:(?:\s|$)/.test(block));
}

export function findUnsupportedSyntax(markdown: string, lines: TextLine[], fences: CodeFence[]): UnsupportedSyntax[] {
  const found = new Map<string, { count: number; line: number }>();
  const add = (id: string, count: number, line: number) => {
    if (!count) return;
    const previous = found.get(id);
    found.set(id, { count: (previous?.count ?? 0) + count, line: Math.min(previous?.line ?? line, line) });
  };

  if (hasFrontMatter(markdown)) add('front-matter', 1, 1);

  for (const { lang, number } of fences) {
    if (DIAGRAM_LANGS.has(lang)) add('diagram', 1, number);
    if (lang === 'math') add('math', 1, number);
  }

  let inMathBlock = false;
  for (const { text: raw, number } of lines) {
    const text = maskLiterals(raw);
    const content = text.replace(/^\s*(?:>\s?)*\s*/, '');

    // $$ 公式块：可以写在一行里，也可以跨多行
    if (inMathBlock) {
      if (content.includes('$$')) inMathBlock = false;
      continue;
    }
    if (/^\$\$/.test(content)) {
      add('math', 1, number);
      inMathBlock = !content.slice(2).includes('$$');
      continue;
    }
    add('math', matches(text, /\$\$[^$]+\$\$/g) + countInlineMath(text), number);
    // \(…\)、\[…\]：里面要有公式的样子，单纯转义括号不算
    add('math', matches(text, /\\\((?=[^)]*(?:\\[a-z]+|[\^_=]))/gi), number);

    add('highlight', countHighlight(text), number);
    add('footnote', matches(text, /\[\^[^\]\s]+\](?!:)/g), number);
    add('task-list', matches(text, /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/g), number);
    add('alert', matches(text, /^\s*(?:>\s*)+\[![a-z]+\]/gi), number);
    add('wiki-link', matches(text, /!?\[\[(?!\d+\]\])[^[\]]+\]\](?!\()/g), number);
    add('toc', matches(content, /^\[toc\]\s*$/gi), number);
    add('container', matches(content, /^:{3,}\s*[\w-]+/g), number);
  }

  const describe: Record<string, (count: number) => [title: string, detail: string]> = {
    'front-matter': () => ['开头的属性区会显示成正文', '用 --- 包起来的 title、tags 这些会原样出现在文章里，发布前删掉。'],
    math: (n) => [`${n} 处公式没有渲染`, '会原样显示 $ 和 LaTeX 代码。可以把公式截图，作为图片插入。'],
    diagram: (n) => [`${n} 个流程图没有渲染`, 'Mermaid、PlantUML 会显示成一段代码。想要图的话，先导出成图片再插入；本来就想展示代码可以忽略。'],
    highlight: (n) => [`${n} 处 ==高亮== 没有渲染`, '会原样显示 == 符号。改成 **加粗**，再在「方案 → 自己调」里选强调样式。'],
    footnote: (n) => [`${n} 处脚注 [^1] 没有渲染`, '脚注的编号和说明都不会正常显示。可以把说明写进括号里；如果是网址，直接写成链接，会自动转成文末注释。'],
    'task-list': (n) => [`${n} 条待办没有渲染`, '会原样显示 [ ] 和 [x]。可以改成普通列表，用 ✅、⬜ 表示状态。'],
    alert: (n) => [`${n} 处提示块标记没有渲染`, '会原样显示 [!NOTE] 这类标记。可以改用「组件 → 信息卡片」。'],
    'wiki-link': (n) => [`${n} 处 [[双链]] 没有渲染`, '会原样显示方括号；![[图片]] 也不会显示图片，请重新插入图片。'],
    toc: () => ['[TOC] 目录没有渲染', '会原样显示 [TOC]。可以改用「组件 → 本文导读」。'],
    container: (n) => [`${n} 处 ::: 容器没有渲染`, '会原样显示 ::: 标记。可以改用「组件 → 信息卡片」。'],
  };

  return [...found].map(([id, { count, line }]) => {
    const [title, detail] = describe[id](count);
    return { id: `syntax-${id}`, title, detail, line };
  });
}
