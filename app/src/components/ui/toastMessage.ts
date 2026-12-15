export type ToastBlock = { kind: 'p'; text: string } | { kind: 'ul'; items: string[] };

/** 提示说明：以「· 」开头的行合成列表，其余的行是段落；空行去掉 */
export function splitToastMessage(text: string): ToastBlock[] {
  const blocks: ToastBlock[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bullet = /^[·•・-]\s*/.exec(line);
    if (bullet) {
      const item = line.slice(bullet[0].length);
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'ul') last.items.push(item);
      else blocks.push({ kind: 'ul', items: [item] });
    } else {
      blocks.push({ kind: 'p', text: line });
    }
  }
  return blocks;
}
