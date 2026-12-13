// AI 排版结果的落地前检查：去掉多余代码围栏、识别截断/删改、生成逐行对比。
// 纯函数，不依赖 DOM 和 React。

export interface AiOutputWarning {
  level: 'danger' | 'warning';
  message: string;
}

export interface AiOutputAnalysis {
  cleaned: string;
  originalChars: number;
  outputChars: number;
  /** 输出正文字数 / 原文正文字数 */
  ratio: number;
  warnings: AiOutputWarning[];
}

/** 模型偶尔会把整篇包进 ```markdown ... ```，这里只剥最外层那一对 */
export function stripOuterCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[\w-]*\s*\n([\s\S]*?)\n```$/);
  return match ? match[1] : trimmed;
}

/**
 * 只保留"正文字符"：汉字、字母、数字。
 * 排版标记（# * > | --- 卡片标签）不计入，这样加标题加粗不会干扰比较。
 */
export function toContentChars(markdown: string): string {
  return markdown
    .replace(/<\/?(SummaryCard|InfoCard|ScrollCard|LongImageCard|CoverCard|TocCard|AuthorCard)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function lastMeaningfulLine(markdown: string): string {
  const lines = markdown.split(/\r?\n/).map((line) => toContentChars(line)).filter((line) => line.length >= 4);
  return lines[lines.length - 1] || '';
}

export function analyzeAiTypesetOutput(original: string, rawOutput: string): AiOutputAnalysis {
  const cleaned = stripOuterCodeFence(rawOutput);
  const originalContent = toContentChars(original);
  const outputContent = toContentChars(cleaned);
  const originalChars = originalContent.length;
  const outputChars = outputContent.length;
  const ratio = originalChars > 0 ? outputChars / originalChars : 1;
  const warnings: AiOutputWarning[] = [];

  if (!cleaned.trim()) {
    warnings.push({ level: 'danger', message: 'AI 返回了空内容。' });
    return { cleaned, originalChars, outputChars, ratio: 0, warnings };
  }

  // 原文最后一句没出现在输出里，基本可以断定被截断了
  const tail = lastMeaningfulLine(original).slice(-20);
  if (tail && !outputContent.includes(tail)) {
    warnings.push({
      level: 'danger',
      message: '原文结尾的内容没有出现在结果中，输出很可能被截断了（文章过长超出模型输出上限）。建议放弃，或把文章分段后再排版。',
    });
  }

  if (ratio < 0.9) {
    warnings.push({
      level: ratio < 0.7 ? 'danger' : 'warning',
      message: `结果的正文字数只有原文的 ${Math.round(ratio * 100)}%，AI 可能删减了部分内容，请在对比中检查标红的行。`,
    });
  } else if (ratio > 1.3) {
    warnings.push({
      level: 'warning',
      message: `结果的正文字数是原文的 ${Math.round(ratio * 100)}%，AI 可能新增或改写了较多内容。`,
    });
  }

  return { cleaned, originalChars, outputChars, ratio, warnings };
}

/** 文章骨架：小标题、排版组件、图片的数量。改写类 Skill 会改动每一句话，只能靠骨架判断有没有被截断或删段 */
export function countStructure(markdown: string) {
  return {
    headings: (markdown.match(/^#{1,6}\s+\S/gm) || []).length,
    components: (markdown.match(/<(SummaryCard|InfoCard|ScrollCard|LongImageCard|CoverCard|TocCard|AuthorCard)\b/g) || []).length,
    images: (markdown.match(/!\[[^\]]*\]\([^)]*\)/g) || []).length,
  };
}

/**
 * 改写全文类 Skill的检查：文字本来就会变，所以不比对原文结尾，
 * 改为检查骨架是否完整、篇幅是否在合理范围内。
 */
export function analyzeAiRewriteOutput(original: string, rawOutput: string): AiOutputAnalysis {
  const cleaned = stripOuterCodeFence(rawOutput);
  const originalChars = toContentChars(original).length;
  const outputChars = toContentChars(cleaned).length;
  const ratio = originalChars > 0 ? outputChars / originalChars : 1;
  const warnings: AiOutputWarning[] = [];

  if (!cleaned.trim()) {
    warnings.push({ level: 'danger', message: 'AI 返回了空内容。' });
    return { cleaned, originalChars, outputChars, ratio: 0, warnings };
  }

  const before = countStructure(original);
  const after = countStructure(cleaned);
  const lost = [
    after.headings < before.headings ? `小标题 ${before.headings} → ${after.headings}` : '',
    after.components < before.components ? `排版组件 ${before.components} → ${after.components}` : '',
    after.images < before.images ? `图片 ${before.images} → ${after.images}` : '',
  ].filter(Boolean);
  if (lost.length) {
    warnings.push({
      level: 'danger',
      message: `结果比原文少了内容（${lost.join('，')}），可能被截断或删掉了段落。建议放弃，或把文章分段处理。`,
    });
  }

  if (ratio < 0.75) {
    warnings.push({
      level: ratio < 0.6 ? 'danger' : 'warning',
      message: `结果的正文字数只有原文的 ${Math.round(ratio * 100)}%，删减较多，请在对比中确认没有丢掉有用的信息。`,
    });
  } else if (ratio > 1.25) {
    warnings.push({
      level: 'warning',
      message: `结果的正文字数是原文的 ${Math.round(ratio * 100)}%，AI 可能加入了原文没有的内容，请重点检查新增的行。`,
    });
  }

  return { cleaned, originalChars, outputChars, ratio, warnings };
}

export type DiffLine = { kind: 'same' | 'added' | 'removed'; text: string };

const MAX_DIFF_CELLS = 4_000_000;

/** 基于 LCS 的逐行 diff；文章过长时返回 null，由调用方退化为只显示结果 */
export function diffLines(before: string, after: string): DiffLine[] | null {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length * b.length > MAX_DIFF_CELLS) return null;

  const cols = b.length + 1;
  const table = new Uint32Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * cols + j] = a[i] === b[j]
        ? table[(i + 1) * cols + j + 1] + 1
        : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      result.push({ kind: 'same', text: a[i] });
      i++;
      j++;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      result.push({ kind: 'removed', text: a[i++] });
    } else {
      result.push({ kind: 'added', text: b[j++] });
    }
  }
  while (i < a.length) result.push({ kind: 'removed', text: a[i++] });
  while (j < b.length) result.push({ kind: 'added', text: b[j++] });
  return result;
}

/**
 * Agent 直接改了 article.md：结果就是文件本身，不去外层代码块；作者让它删减时少了内容是正常的，
 * 所以只提醒、不标红。
 */
export function analyzeAgentEdit(original: string, edited: string): AiOutputAnalysis {
  const originalChars = toContentChars(original).length;
  const outputChars = toContentChars(edited).length;
  const ratio = originalChars > 0 ? outputChars / originalChars : 1;
  const warnings: AiOutputWarning[] = [];
  if (!edited.trim()) {
    warnings.push({ level: 'danger', message: '它把文章清空了。' });
    return { cleaned: edited, originalChars, outputChars, ratio: 0, warnings };
  }
  const before = countStructure(original);
  const after = countStructure(edited);
  const lost = [
    after.headings < before.headings ? `小标题 ${before.headings} → ${after.headings}` : '',
    after.components < before.components ? `排版组件 ${before.components} → ${after.components}` : '',
    after.images < before.images ? `图片 ${before.images} → ${after.images}` : '',
  ].filter(Boolean);
  if (lost.length) warnings.push({ level: 'warning', message: `比原文少了：${lost.join('，')}。不是你要它删的话，在对比里确认一下。` });
  if (ratio < 0.6) warnings.push({ level: 'warning', message: `正文字数只有原文的 ${Math.round(ratio * 100)}%，删减较多。` });
  const changedFacts = lostFigures(original, edited);
  if (changedFacts.length) warnings.push({ level: 'warning', message: `这些数字或日期被改动或删掉了：${changedFacts.join('、')}，核对一下是不是你要的。` });
  return { cleaned: edited, originalChars, outputChars, ratio, warnings };
}

/** 数字、日期、金额、百分比（带常见单位），比如 2024年、3.5%、12月3日、1.2万元 */
const FIGURE = /\d+(?:[.,:：/-]\d+)*(?:\s?(?:%|％|年|月|日|号|万|亿|元|岁|倍|天|小时|分钟|秒|人|篇|次|个|km|kg|ms)(?:元|人|次|个)?)?/g;

/** 原文里有、改后没有的数字和日期（最多列 6 个）；链接和图片地址里的数字不算 */
export function lostFigures(original: string, edited: string): string[] {
  const strip = (text: string) => text.replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/^#{1,6}\s*\d+\s*\|/gm, ' ');
  const after = new Set(strip(edited).match(FIGURE) ?? []);
  const lost: string[] = [];
  for (const figure of new Set(strip(original).match(FIGURE) ?? [])) {
    if (!after.has(figure) && !lost.includes(figure)) lost.push(figure);
    if (lost.length >= 6) break;
  }
  return lost;
}
