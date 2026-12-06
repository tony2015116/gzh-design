/**
 * 编辑区和预览按「源码行」对齐滚动。
 *
 * 以前按滚动百分比同步：编辑区里一行图片语法，在预览里是一张几百像素高的图，
 * 卡片、表格也一样，比例一偏，左右就对不上了。现在用「源码位置」做中间量：
 * - 编辑区顶部停在第几行、这一行滚过了几成（行号 + 小数），由编辑器按实际排版算出；
 * - 预览：每个块前面有一个 <template data-line> 锚点（Preview 的 sourceAnchors），
 *   得到「第 N 行的块在预览的哪个像素」；
 * 两者配成一张表，在相邻锚点之间线性插值，滚动是连续的，而不是每过一个块跳一下。
 * 文章开头、结尾各补一个虚拟锚点，两头都能严丝合缝地对齐。
 *
 * 为什么不直接比两边的像素：CodeMirror 只排版可见的部分，看不见的行高是估出来的，
 * 中文长段落会被估矮好几倍。可见区域附近的位置是准的，所以只在那里取「行号 + 小数」。
 * 预览带动编辑区时，目标行可能还没排版，先跳过去，等它排好再校正一次。
 *
 * 两边互相跟随天然是个回环：A 写了 B 的 scrollTop，B 又触发 scroll 事件回写 A。
 * 所以记下是谁在驱动，另一边在一小段时间内忽略自己的 scroll 事件。
 */

/** 一对锚点：[源码位置（行号，可带小数）, 预览 scrollTop] */
export type AnchorPair = [number, number];

/** 在锚点表上插值。from=0 用源码位置查预览像素，from=1 反过来。锚点须两维都严格递增。 */
export function interpolate(pairs: AnchorPair[], value: number, from: 0 | 1): number {
  const to = from === 0 ? 1 : 0;
  if (pairs.length === 0) return 0;
  if (value <= pairs[0][from]) return pairs[0][to];
  for (let i = 1; i < pairs.length; i++) {
    const a = pairs[i - 1];
    const b = pairs[i];
    if (value <= b[from]) {
      const span = b[from] - a[from];
      const t = span > 0 ? (value - a[from]) / span : 0;
      return a[to] + t * (b[to] - a[to]);
    }
  }
  return pairs[pairs.length - 1][to];
}

/**
 * 预览锚点 [行号, 预览像素] 配成锚点表。
 * 首尾补 [0, 0] 和 [总行数, 预览最大滚动距离]，中间只保留两维都严格递增的点。
 */
export function buildAnchorPairs(previewAnchors: Array<[number, number]>, lineCount: number, previewMax: number): AnchorPair[] {
  const pairs: AnchorPair[] = [[0, 0]];
  [...previewAnchors].sort((a, b) => a[0] - b[0]).forEach(([line, previewY]) => {
    if (line >= lineCount || previewY >= previewMax) return;
    const last = pairs[pairs.length - 1];
    if (line > last[0] && previewY > last[1]) pairs.push([line, previewY]);
  });
  const last = pairs[pairs.length - 1];
  if (lineCount > last[0] && previewMax > last[1]) pairs.push([lineCount, Math.max(0, previewMax)]);
  return pairs;
}

/* ---------------- 编辑区 ---------------- */

/** 滚动同步需要编辑器提供的东西 */
export interface SyncEditor {
  scroller: HTMLElement;
  /** 总行数 */
  lineCount(): number;
  /** scrollTop 处对应的源码位置：行号（0 起）+ 这一行滚过的比例 */
  positionAt(scrollTop: number): number;
  /** 让源码位置 position 停在顶部所需的 scrollTop */
  scrollTopFor(position: number): number;
}

/* ---------------- 预览：读锚点 ---------------- */

/** 预览里每个锚点对应块的 [行号, 相对滚动容器内容顶部的像素] */
export function readPreviewAnchors(container: HTMLElement): Array<[number, number]> {
  const base = container.getBoundingClientRect().top - container.scrollTop;
  const anchors: Array<[number, number]> = [];
  container.querySelectorAll<HTMLTemplateElement>('template[data-line]').forEach((marker) => {
    let block = marker.nextElementSibling;
    while (block && block.tagName === 'TEMPLATE') block = block.nextElementSibling;
    // 这一块渲染成了空（比如没有条目的卡片），跳过，交给相邻锚点插值
    if (!block || block.previousElementSibling !== marker) return;
    const line = Number(marker.dataset.line);
    if (!Number.isFinite(line)) return;
    anchors.push([line, block.getBoundingClientRect().top - base]);
  });
  return anchors;
}

/* ---------------- 双向跟随 ---------------- */

export type ScrollSide = 'editor' | 'preview';

/** 驱动方写完对面后，对面这段时间里的 scroll 事件视为回声，不再反向同步 */
const ECHO_MS = 120;

export interface ScrollSyncController {
  onEditorScroll: () => void;
  onPreviewScroll: () => void;
  dispose: () => void;
}

export function createScrollSync(
  getEditor: () => SyncEditor | null,
  getPreview: () => HTMLElement | null,
): ScrollSyncController {
  let driver: ScrollSide | null = null;
  let driverUntil = 0;
  let frame: number | null = null;
  let pendingFrom: ScrollSide | null = null;
  let settle: number | null = null;

  const sync = (from: ScrollSide) => {
    const source = getEditor();
    const preview = getPreview();
    if (!source || !preview) return;
    const editor = source.scroller;
    const editorMax = editor.scrollHeight - editor.clientHeight;
    const previewMax = preview.scrollHeight - preview.clientHeight;
    if (editorMax <= 0 || previewMax <= 0) return;

    const pairs = buildAnchorPairs(readPreviewAnchors(preview), source.lineCount(), previewMax);
    if (from === 'editor') {
      preview.scrollTop = editor.scrollTop >= editorMax - 1 ? previewMax : interpolate(pairs, source.positionAt(editor.scrollTop), 0);
      return;
    }
    if (preview.scrollTop >= previewMax - 1) { editor.scrollTop = editorMax; return; }
    const position = interpolate(pairs, preview.scrollTop, 1);
    editor.scrollTop = source.scrollTopFor(position);
    // 目标行刚进入可视区，编辑器排好版后行高才准，再校正一次
    if (settle !== null) window.cancelAnimationFrame(settle);
    settle = window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      settle = null;
      if (driver !== 'preview') return;
      driverUntil = performance.now() + ECHO_MS;
      editor.scrollTop = source.scrollTopFor(position);
    }));
  };

  const handle = (side: ScrollSide) => {
    const now = performance.now();
    if (driver && driver !== side && now < driverUntil) return;
    driver = side;
    driverUntil = now + ECHO_MS;
    pendingFrom = side;
    if (frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (pendingFrom) sync(pendingFrom);
      pendingFrom = null;
      // 写完对面之后再续一段，挡住这次写入引起的回声
      driverUntil = performance.now() + ECHO_MS;
    });
  };

  return {
    onEditorScroll: () => handle('editor'),
    onPreviewScroll: () => handle('preview'),
    dispose: () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (settle !== null) window.cancelAnimationFrame(settle);
      frame = null;
      settle = null;
    },
  };
}
