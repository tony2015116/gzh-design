import { diff } from '@codemirror/merge';

/**
 * 关键内容：AI 改稿时最容易「顺手」改掉、又最不该被悄悄改掉的东西。
 * 日期、时间、数字（含中文数字、金额、百分比）、引号里的引语、《书名》、`>` 引用。
 * 人名不单独认：靠规则认中文人名误报太多；放在引号、书名号里的照样能抓到。
 */
export type FactKind = 'date' | 'time' | 'number' | 'quote' | 'book' | 'blockquote';

export const FACT_LABEL: Record<FactKind, string> = {
  date: '日期',
  time: '时间',
  number: '数字',
  quote: '引语',
  book: '书名',
  blockquote: '引用',
};

export interface Fact {
  kind: FactKind;
  from: number;
  to: number;
  text: string;
}

/** 一处被改动的关键内容 */
export interface KeyChange {
  kind: FactKind;
  /** 原来的样子 */
  before: string;
  /** 现在的样子；空字符串表示删掉了 */
  after: string;
  /** 在改之前正文里的位置 */
  fromA: number;
  toA: number;
  /** 在改之后正文里的位置（删掉时 fromB === toB） */
  fromB: number;
  toB: number;
}

const CN = '零〇一二两三四五六七八九十百千万亿';
const CN_DAY = '(?:\\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])';
const CN_MONTH = '(?:\\d{1,2}|十[一二]?|[一二三四五六七八九])';
const TIME_NUM = '(?:\\d{1,2}|[一二三四五六七八九十两]{1,3})';
const TIME_TAIL = `(?:半|钟|多|一刻|三刻|\\d{1,2}分|[一二三四五六七八九十]{1,3}分)`;

/** 先认的优先：引用、引语、书名里的数字算在它们里面，不再单独报 */
const PATTERNS: Array<[FactKind, RegExp]> = [
  ['blockquote', /^>[^\n]*\S[^\n]*/gm],
  ['quote', /“[^”\n]{1,160}”|「[^」\n]{1,160}」|『[^』\n]{1,160}』/g],
  ['book', /《[^》\n]{1,60}》/g],
  ['date', new RegExp(
    `(?:\\d{4}|[〇零一二三四五六七八九]{4})年(?:${CN_MONTH}月(?:${CN_DAY}[日号])?)?` +
    `|${CN_MONTH}月(?:份|${CN_DAY}[日号])` +
    `|\\d{4}[-/.]\\d{1,2}(?:[-/.]\\d{1,2})?`,
    'g',
  )],
  ['time', new RegExp(
    `(?:凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|半夜|夜里)${TIME_NUM}点${TIME_TAIL}?` +
    `|${TIME_NUM}点${TIME_TAIL}` +
    `|\\d{1,2}点|\\d{1,2}:\\d{2}`,
    'g',
  )],
  ['number', new RegExp(
    `\\d+(?:[.,]\\d+)*\\s?(?:%|％|‰)?(?:万|亿|千)?(?:元|块|美元|岁|倍|年|个月|月|天|周|小时|分钟|秒|次|个|人|篇|家|斤|公斤|公里|米|成|期|w|k)?` +
    `|[${CN}]+(?:块钱|元|块|岁|倍|年|个月|天|周|小时|分钟|次|人|篇|家|斤|公斤|公里|米|成|期)`,
    'g',
  )],
];

/** 链接、图片地址、代码里的数字不算：换成等长空格，位置不变 */
function maskNoise(text: string): string {
  const blank = (match: string) => match.replace(/[^\n]/g, ' ');
  return text
    .replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, (match) => {
      // 链接文字本身还是正文，只遮住地址
      const close = match.indexOf('](');
      return match.slice(0, close + 1) + blank(match.slice(close + 1));
    })
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/<[^>\n]+>/g, blank)
    // 萝卜的编号标题「# 01 | 标题」里的编号
    .replace(/^(#{1,6}\s*)(\d+)(\s*\|)/gm, (_all, head: string, num: string, bar: string) => head + blank(num) + bar);
}

/** 找出一段文字里的关键内容（按位置排序，不重叠） */
export function findFacts(text: string): Fact[] {
  const masked = maskNoise(text);
  const taken: Fact[] = [];
  const overlaps = (from: number, to: number) => taken.some((fact) => fact.from < to && from < fact.to);
  for (const [kind, pattern] of PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of masked.matchAll(pattern)) {
      const raw = match[0];
      const trimmed = raw.trimEnd();
      if (!trimmed.trim()) continue;
      const from = match.index ?? 0;
      const to = from + trimmed.length;
      if (overlaps(from, to)) continue;
      taken.push({ kind, from, to, text: text.slice(from, to) });
    }
  }
  return taken.sort((a, b) => a.from - b.from);
}

type Change = { fromA: number; toA: number; fromB: number; toB: number };

/** 原文位置 → 改后位置；start 为关键内容的开头，end 为结尾 */
function mapStart(changes: readonly Change[], pos: number): number {
  let offset = 0;
  for (const change of changes) {
    if (change.fromA >= pos) break;
    if (change.toA <= pos) offset += (change.toB - change.fromB) - (change.toA - change.fromA);
    else return change.fromB;
  }
  return pos + offset;
}

function mapEnd(changes: readonly Change[], pos: number): number {
  let offset = 0;
  for (const change of changes) {
    if (change.fromA >= pos) break;
    if (change.toA <= pos) offset += (change.toB - change.fromB) - (change.toA - change.fromA);
    else return change.toB;
  }
  return pos + offset;
}

/**
 * 原文里的关键内容哪些被改了、改成了什么。
 * changes 可以传入已经算好的差异（审阅时用编辑器里的），不传就自己算。
 */
export function findKeyChanges(original: string, edited: string, changes?: readonly Change[]): KeyChange[] {
  if (original === edited) return [];
  const diffs = changes ?? diff(original, edited);
  if (!diffs.length) return [];
  const out: KeyChange[] = [];
  for (const fact of findFacts(original)) {
    const touched = diffs.some((change) => change.fromA < fact.to && change.toA > fact.from
      // 在关键内容中间插了字（比如 12月3日 → 12月13日）
      || (change.fromA === change.toA && change.fromA > fact.from && change.fromA < fact.to));
    if (!touched) continue;
    let fromB = mapStart(diffs, fact.from);
    let toB = Math.max(fromB, mapEnd(diffs, fact.to));
    // 一处差异跨过了关键内容的边界（比如「3日那天」→「5日那天」）：边界外原样保留的字不算进来
    const head = diffs.find((change) => change.fromA < fact.from && fact.from < change.toA);
    if (head) {
      const extra = original.slice(head.fromA, fact.from);
      if (edited.startsWith(extra, fromB) && fromB + extra.length <= toB) fromB += extra.length;
    }
    const tail = diffs.find((change) => change.fromA < fact.to && fact.to < change.toA);
    if (tail) {
      const extra = original.slice(fact.to, tail.toA);
      if (extra && edited.slice(fromB, toB).endsWith(extra) && toB - extra.length >= fromB) toB -= extra.length;
    }
    const after = edited.slice(fromB, toB);
    if (after === fact.text) continue;
    out.push({ kind: fact.kind, before: fact.text, after: after.trim() ? after : '', fromA: fact.from, toA: fact.to, fromB, toB: after.trim() ? toB : fromB });
  }
  return out;
}

/** 列表里显示用：太长的截短 */
export function clipFact(text: string, max = 18): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
