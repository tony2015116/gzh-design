/** 把时间线里连续的工具步骤收成一组，回复和提问保持独立 */
export type TimelineItem<T> = { kind: 'one'; entry: T } | { kind: 'steps'; id: string | number; steps: T[] };

export function groupTimeline<T extends { id: string | number; role: string }>(entries: T[]): TimelineItem<T>[] {
  const out: TimelineItem<T>[] = [];
  for (const entry of entries) {
    if (entry.role !== 'tool') { out.push({ kind: 'one', entry }); continue; }
    const last = out[out.length - 1];
    if (last?.kind === 'steps') last.steps.push(entry);
    else out.push({ kind: 'steps', id: entry.id, steps: [entry] });
  }
  return out;
}
