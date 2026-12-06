import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { insertImages, pickImageFiles, type EditorAdapter } from '../../features/images/insertImages';
import { getTextareaLineTops } from '../../features/layout/scrollSync';

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  editorRef?: React.Ref<HTMLTextAreaElement>;
  onScroll?: React.UIEventHandler<HTMLTextAreaElement>;
  /** 图片没能传到 PicGo 图床时通知用户（正文里不会留下这张图） */
  onUploadError?: (name: string, reason: string) => void;
}

/** 行号栏每行的默认高度，和 textarea 的 leading-6 一致 */
const ROW_HEIGHT = 24;

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === 'function') ref(value);
  else (ref as React.MutableRefObject<T | null>).current = value;
}

/**
 * 在 textarea 里替换一段文字，并保留浏览器自带的撤销记录。
 * 直接 onChange(新正文) 会让 textarea 整体换值，Ctrl+Z 就撤不回粘贴图片之前的状态了；
 * execCommand('insertText') 走的是正常的输入路径，撤销栈完整。不支持时再退回整体替换。
 */
function replaceRange(textarea: HTMLTextAreaElement, start: number, end: number, text: string, fallback: (next: string) => void) {
  textarea.focus();
  textarea.setSelectionRange(start, end);
  let ok = false;
  try {
    ok = document.execCommand('insertText', false, text);
  } catch {
    ok = false;
  }
  if (!ok) {
    const next = textarea.value.slice(0, start) + text + textarea.value.slice(end);
    fallback(next);
    requestAnimationFrame(() => textarea.setSelectionRange(start + text.length, start + text.length));
  }
}

/** 鼠标位置对应的 textarea 字符偏移；浏览器不支持时返回 null */
function caretFromPoint(textarea: HTMLTextAreaElement, x: number, y: number): number | null {
  // textarea 内部不暴露文字节点，caretPositionFromPoint 拿到的是 textarea 本身和偏移
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position && position.offsetNode === textarea) return position.offset;
  return null;
}

export const Editor: React.FC<EditorProps> = ({ value, onChange, editorRef, onScroll, onUploadError }) => {
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [rowHeights, setRowHeights] = useState<number[]>([]);
  const [width, setWidth] = useState(0);

  const setTextarea = useCallback((node: HTMLTextAreaElement | null) => {
    textareaRef.current = node;
    assignRef(editorRef, node);
  }, [editorRef]);

  // 宽度变了折行就变，行号栏要重新量
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(textarea.clientWidth));
    observer.observe(textarea);
    return () => observer.disconnect();
  }, []);

  // 行号对齐自动折行后的逻辑行：一个长段落折成三行，行号栏这一格也是三行高
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const tops = getTextareaLineTops(textarea);
    const heights = tops.map((top, index) => (index + 1 < tops.length ? tops[index + 1] - top : ROW_HEIGHT));
    setRowHeights(heights);
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
  }, [value, width]);

  const lineCount = value.split('\n').length;

  const handleScroll: React.UIEventHandler<HTMLTextAreaElement> = (event) => {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = event.currentTarget.scrollTop;
    }
    onScroll?.(event);
  };

  const adapterFor = (textarea: HTMLTextAreaElement): EditorAdapter => ({
    getValue: () => textarea.value,
    replaceRange: (from, to, text) => replaceRange(textarea, from, to, text, onChange),
  });

  /** 粘贴：剪贴板里有图片文件就全部按顺序上传；只有文字时交给浏览器默认处理 */
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = pickImageFiles(e.clipboardData.files);
    if (!files.length) return;
    e.preventDefault();
    const textarea = e.currentTarget;
    void insertImages(files, adapterFor(textarea), textarea.selectionStart, textarea.selectionEnd, { onError: onUploadError });
  };

  const [dragging, setDragging] = useState(false);
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes('Files');

  /** 拖入图片：插在松手的位置（取不到就插在光标处） */
  const handleDrop = (e: React.DragEvent<HTMLTextAreaElement>) => {
    setDragging(false);
    const files = pickImageFiles(e.dataTransfer.files);
    if (!files.length) return;
    e.preventDefault();
    const textarea = e.currentTarget;
    textarea.focus();
    const at = caretFromPoint(textarea, e.clientX, e.clientY) ?? textarea.selectionStart;
    void insertImages(files, adapterFor(textarea), at, at, { onError: onUploadError });
  };

  return (
    <div className="flex h-[calc(100%-2.5rem)] w-full">
      <div
        ref={gutterRef}
        aria-hidden
        className="w-12 flex-none select-none overflow-hidden border-r border-gray-100 bg-gray-50 py-6 pl-2 pr-3 text-right font-mono text-sm leading-6 text-gray-400"
      >
        {Array.from({ length: lineCount }, (_, index) => (
          <div key={index} style={{ height: `${rowHeights[index] ?? ROW_HEIGHT}px` }}>
            {index + 1}
          </div>
        ))}
      </div>
      <textarea
        aria-label="Markdown 正文"
        ref={setTextarea}
        onScroll={handleScroll}
        onPaste={handlePaste}
        onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`h-full w-full resize-none p-6${dragging ? ' bg-emerald-50/60' : ''} font-mono text-sm leading-6 text-gray-800 !border-0 focus:outline-none focus:ring-0`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="在此输入 Markdown..."
        spellCheck={false}
      />
    </div>
  );
};
