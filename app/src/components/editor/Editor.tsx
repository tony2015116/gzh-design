import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hasRemoteUpload, uploadImageBlob } from '../../services/imageUpload';
import { blobToDataUrl, prepareImage } from '../../services/imagePrepare';
import { getTextareaLineTops } from '../../features/layout/scrollSync';

interface EditorProps {
  value: string;
  onChange: (value: string) => void;
  editorRef?: React.Ref<HTMLTextAreaElement>;
  onScroll?: React.UIEventHandler<HTMLTextAreaElement>;
  /** 图床上传失败、已改用 Base64 时通知用户 */
  onUploadFallback?: (reason: string) => void;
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

export const Editor: React.FC<EditorProps> = ({ value, onChange, editorRef, onScroll, onUploadFallback }) => {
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

  /** 在 textarea 当前内容里找到占位符并替换；找不到（用户已删掉）就什么都不做 */
  const replacePlaceholder = (textarea: HTMLTextAreaElement, placeholder: string, replacement: string) => {
    const at = textarea.value.indexOf(placeholder);
    if (at < 0) return;
    replaceRange(textarea, at, at + placeholder.length, replacement, onChange);
  };

  /**
   * 粘贴图片：先插一个占位，处理完再换成真正的图片语法。
   * Base64 用引用式链接放在文末，正文里只留一行 ![截图][image-xxx]，编辑区不会被几 MB 的字符淹没。
   */
  const handleImage = async (file: File, textarea: HTMLTextAreaElement, start: number, end: number) => {
    const id = Math.random().toString(36).substring(2, 8);
    const placeholder = `![处理中...](uploading-${id})`;
    replaceRange(textarea, start, end, `${placeholder}\n`, onChange);

    let blob: Blob = file;
    try {
      blob = await prepareImage(file);
    } catch {
      // 解码失败就用原文件，至少不丢图
    }

    if (hasRemoteUpload()) {
      try {
        const remoteUrl = await uploadImageBlob(blob);
        replacePlaceholder(textarea, placeholder, `![图片](${remoteUrl})`);
        return;
      } catch (err) {
        console.warn('Upload failed, falling back to base64:', err);
        onUploadFallback?.(err instanceof Error ? err.message : String(err));
      }
    }

    const dataUrl = await blobToDataUrl(blob);
    const refName = `image-${id}`;
    replacePlaceholder(textarea, placeholder, `![截图][${refName}]`);
    const tail = textarea.value.length;
    replaceRange(textarea, tail, tail, `\n\n[${refName}]: ${dataUrl}\n`, onChange);
    const at = textarea.value.indexOf(`![截图][${refName}]`);
    if (at >= 0) {
      const caret = at + `![截图][${refName}]`.length;
      textarea.setSelectionRange(caret, caret);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData.items;
    let imageItem: DataTransferItem | null = null;

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf('image/') === 0) {
        imageItem = items[i];
        break;
      }
    }
    if (!imageItem) return;

    e.preventDefault();
    const file = imageItem.getAsFile();
    if (!file) return;

    const textarea = e.currentTarget;
    void handleImage(file, textarea, textarea.selectionStart, textarea.selectionEnd);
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
        className="h-full w-full resize-none p-6 font-mono text-sm leading-6 text-gray-800 !border-0 focus:outline-none focus:ring-0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="在此输入 Markdown..."
        spellCheck={false}
      />
    </div>
  );
};
