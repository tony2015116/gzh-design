/**
 * 编辑区和预览按「源码行」对齐滚动。
 *
 * 以前按滚动百分比同步：编辑区里一行图片语法，在预览里是一张几百像素高的图，
 * 卡片、表格也一样，比例一偏，左右就对不上了。现在两边各自算出「第 N 行在哪个像素」：
 * - 预览：每个块前面有一个 <template data-line> 锚点（Preview 的 sourceAnchors），
 *   取它后面那个元素的位置；
 * - 编辑区：textarea 会自动折行，逻辑行的像素位置要用一个同字体、同宽度的镜像层量出来。
 * 两边的锚点配成一张表，在相邻锚点之间线性插值，滚动就是连续的，而不是每过一个块跳一下。
 * 文章开头、结尾各补一个虚拟锚点，两头都能严丝合缝地对齐。
 *
 * 两边互相跟随天然是个回环：A 写了 B 的 scrollTop，B 又触发 scroll 事件回写 A。
 * 所以记下是谁在驱动，另一边在一小段时间内忽略自己的 scroll 事件。
 */

/** 一对锚点：[编辑区 scrollTop, 预览 scrollTop] */
export type AnchorPair = [number, number];

/** 在锚点表上插值。from=0 用编辑区坐标查预览，from=1 反过来。锚点须两维都严格递增。 */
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
 * 把两边按行号量出来的位置配成锚点表。
 * editorTops[line] 是编辑区第 line 行（0 起）的像素位置；previewAnchors 是 [行号, 预览像素]。
 * 结果首尾补 [0,0] 和 [两边最大滚动距离]，中间只保留两维都严格递增的点。
 */
export function buildAnchorPairs(
  editorTops: number[],
  previewAnchors: Array<[number, number]>,
  editorMax: number,
  previewMax: number,
): AnchorPair[] {
  const pairs: AnchorPair[] = [[0, 0]];
  previewAnchors.forEach(([line, previewY]) => {
    const editorY = editorTops[line];
    if (editorY === undefined) return;
    if (editorY >= editorMax || previewY >= previewMax) return;
    const last = pairs[pairs.length - 1];
    if (editorY > last[0] && previewY > last[1]) pairs.push([editorY, previewY]);
  });
  const last = pairs[pairs.length - 1];
  if (editorMax > last[0] && previewMax > last[1]) pairs.push([Math.max(0, editorMax), Math.max(0, previewMax)]);
  return pairs;
}

/* ---------------- 编辑区：量 textarea 里每个逻辑行的位置 ---------------- */

const MIRRORED_STYLES = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing',
  'paddingTop', 'paddingLeft', 'paddingRight', 'tabSize', 'wordBreak', 'overflowWrap', 'textIndent',
] as const;

/** 超过这个长度的行不实际排版，按字符数估算高度 */
const LONG_LINE = 4000;

const lineTopCache =new WeakMap<HTMLTextAreaElement, { value: string; width: number; tops: number[] }>();

/**
 * textarea 里第 i 个逻辑行顶部到内容顶部的像素距离（含上内边距，和 scrollTop 同一坐标）。
 * 结果按「正文 + 宽度」缓存：同一版正文只量一次，滚动时直接用。
 */
export function getTextareaLineTops(textarea: HTMLTextAreaElement): number[] {
  const value = textarea.value;
  const width = textarea.clientWidth;
  const cached = lineTopCache.get(textarea);
  if (cached && cached.value === value && cached.width === width) return cached.tops;

  const computed = window.getComputedStyle(textarea);
  const mirror = document.createElement('div');
  MIRRORED_STYLES.forEach((key) => { mirror.style[key] = computed[key]; });
  Object.assign(mirror.style, {
    position: 'absolute',
    visibility: 'hidden',
    pointerEvents: 'none',
    top: '0',
    left: '-99999px',
    boxSizing: 'border-box',
    width: `${width}px`,
    whiteSpace: 'pre-wrap',
    border: '0',
  });
  document.body.append(mirror);

  // Base64 图片的引用定义一行就有几 MB，每次按键都让镜像层排版一遍太贵。
  // 编辑区是等宽字体，这种超长行按「每行能放几个字符」估算折行数，误差在一行以内。
  const probe = document.createElement('span');
  probe.textContent = '0'.repeat(100);
  mirror.append(probe);
  const charWidth = probe.getBoundingClientRect().width / 100 || 8;
  probe.remove();
  const lineHeight = Number.parseFloat(computed.lineHeight) || 24;
  const contentWidth = width - (Number.parseFloat(computed.paddingLeft) || 0) - (Number.parseFloat(computed.paddingRight) || 0);
  const charsPerRow = Math.max(1, Math.floor(contentWidth / charWidth));

  const fragment = document.createDocumentFragment();
  value.split('\n').forEach((line) => {
    const row = document.createElement('div');
    if (line.length > LONG_LINE) {
      row.style.height = `${Math.ceil(line.length / charsPerRow) * lineHeight}px`;
    } else {
      // 空行也要占一行高
      row.textContent = line || '​';
    }
    fragment.append(row);
  });
  mirror.append(fragment);
  const tops = Array.from(mirror.children, (row) => (row as HTMLElement).offsetTop);
  mirror.remove();

  lineTopCache.set(textarea, { value, width, tops });
  return tops;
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
  getEditor: () => HTMLTextAreaElement | null,
  getPreview: () => HTMLElement | null,
): ScrollSyncController {
  let driver: ScrollSide | null = null;
  let driverUntil = 0;
  let frame: number | null = null;
  let pendingFrom: ScrollSide | null = null;

  const sync = (from: ScrollSide) => {
    const editor = getEditor();
    const preview = getPreview();
    if (!editor || !preview) return;
    const editorMax = editor.scrollHeight - editor.clientHeight;
    const previewMax = preview.scrollHeight - preview.clientHeight;
    if (editorMax <= 0 || previewMax <= 0) return;

    const pairs = buildAnchorPairs(getTextareaLineTops(editor), readPreviewAnchors(preview), editorMax, previewMax);
    if (from === 'editor') {
      preview.scrollTop = editor.scrollTop >= editorMax - 1 ? previewMax : interpolate(pairs, editor.scrollTop, 0);
    } else {
      editor.scrollTop = preview.scrollTop >= previewMax - 1 ? editorMax : interpolate(pairs, preview.scrollTop, 1);
    }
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
      frame = null;
    },
  };
}
