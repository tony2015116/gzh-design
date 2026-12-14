import { formatTime, type Article } from './libraryModel';

/**
 * 文章栏里每篇文章的状态，自动判断，只有「已定稿」要自己标：
 * 待审（有没审完的 AI 改动）> 推送 / 定稿里较晚的那件事（之后又改了正文就加一个橙点）> 写作中。
 */
export type ArticleStatus = 'review' | 'draft' | 'pushed' | 'changed' | 'final' | 'final-changed';
export type StatusFilter = 'all' | 'review' | 'draft' | 'pushed' | 'final';

export interface StatusInfo {
  status: ArticleStatus;
  /** 筛选时归到哪一组 */
  group: Exclude<StatusFilter, 'all'>;
  label: string;
  /** 悬停时多说一句 */
  detail: string;
  /** 待审还剩几处（-1：有，还没数出来） */
  pending?: number;
}

/** 推送或定稿之后这么久以内的保存不算「又改了」（推送前会先存一次） */
const GRACE = 5_000;

export function articleStatus(article: Pick<Article, 'meta' | 'updatedAt'>, pending?: number): StatusInfo {
  if (pending !== undefined) {
    return {
      status: 'review', group: 'review', pending,
      label: pending > 0 ? `待审 ${pending}` : '待审',
      detail: pending > 0 ? `AI 的改动还有 ${pending} 处没审，打开这篇接着审` : 'AI 的改动还没审完，打开这篇接着审',
    };
  }
  const pushedAt = article.meta.draftPushedAt ?? 0;
  const finalAt = article.meta.finalizedAt ?? 0;
  if (!pushedAt && !finalAt) return { status: 'draft', group: 'draft', label: '写作中', detail: '还没定稿，也没推送过' };
  const changedAfter = (at: number) => article.updatedAt > at + GRACE;
  if (pushedAt >= finalAt) {
    return changedAfter(pushedAt)
      ? { status: 'changed', group: 'pushed', label: '推送后改过', detail: `${formatTime(pushedAt)} 推送，之后又改了正文，记得重新推送` }
      : { status: 'pushed', group: 'pushed', label: '已推草稿', detail: `${formatTime(pushedAt)} 推送到草稿箱` };
  }
  return changedAfter(finalAt)
    ? { status: 'final-changed', group: 'final', label: '定稿后改过', detail: `${formatTime(finalAt)} 定稿，之后又改了正文` }
    : { status: 'final', group: 'final', label: '已定稿', detail: `${formatTime(finalAt)} 标为定稿` };
}

export const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'review', label: '待审' },
  { id: 'draft', label: '写作中' },
  { id: 'pushed', label: '已推' },
  { id: 'final', label: '定稿' },
];
