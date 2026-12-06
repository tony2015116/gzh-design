import type { BlockComponent } from './types';

/**
 * 给预览块分配稳定的 id（也是 React 的 key）。
 *
 * 以前每次解析都用 Math.random() 生成 id，React 每敲一个字就把整篇预览卸载重建：
 * 每个 <img> 都是新元素，Base64 图片要重新解码，长文里能看到图片闪一下，输入也会卡。
 *
 * 这里用「块类型 + 内容指纹 + 同内容出现序号」做 id：
 * - 只改一个段落，只有这一段的 id 变，其他块原样复用，图片不重新解码；
 * - 在上面插一行，下面的块内容没变，id 也不变（不用行号做 id 正是为此）；
 * - 两段完全相同的内容靠出现序号区分，不会撞 key。
 */

/** FNV-1a 32 位；超长字符串（Base64 图片）只取长度和首尾，避免每次按键都扫几 MB */
export function fingerprint(text: string): string {
  const SAMPLE = 4096;
  const source = text.length > SAMPLE * 2
    ? `${text.length}:${text.slice(0, SAMPLE)}${text.slice(-SAMPLE)}`
    : text;
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const serialize = (value: unknown): string => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
};

export function assignStableIds(components: BlockComponent[]): void {
  const seen = new Map<string, number>();
  components.forEach((component) => {
    const base = `${component.type}-${fingerprint(`${serialize(component.content)}\u0000${serialize(component.metadata)}`)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    component.id = count === 0 ? base : `${base}-${count}`;
  });
}
