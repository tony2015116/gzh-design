/**
 * 把粘贴 / 拖入的图片文件插进正文：先放占位，逐张交给 PicGo，传好一张换一张。
 *
 * 编辑器只需要提供几个最基本的操作（EditorAdapter），textarea 和 CodeMirror 都能用同一套逻辑。
 * 占位文字里带序号（上传中 2/5），用户能看到进度；某张失败只删掉那一张的占位并报告原因，不影响其余。
 */
import { storeArticleImage } from '../../services/articleImageStore';
import { prepareImage } from '../../services/imagePrepare';

export interface EditorAdapter {
  /** 当前正文 */
  getValue(): string;
  /** 用 text 替换 [from, to)，要保留编辑器的撤销记录 */
  replaceRange(from: number, to: number, text: string): void;
}

export interface InsertImagesOptions {
  /** 单张上传失败时回调（文件名、原因） */
  onError?: (name: string, reason: string) => void;
  /** 依赖注入，方便测试 */
  upload?: (blob: Blob) => Promise<string>;
  prepare?: (blob: Blob) => Promise<Blob>;
}

/** 剪贴板 / 拖放里挑出图片文件，保持原顺序 */
export function pickImageFiles(list: FileList | File[] | null | undefined): File[] {
  return Array.from(list ?? []).filter((file) => file.type.startsWith('image/'));
}

const altOf = (file: File) => {
  const name = file.name.replace(/\.[^.]+$/, '').trim();
  // 剪贴板里的截图都叫 image.png，没有信息量
  return !name || /^image$/i.test(name) ? '图片' : name.replace(/[[\]]/g, '');
};

/**
 * 在 [from, to) 处插入这些图片。返回成功插入的张数。
 * 多张图各占一行，图之间空一行，和手写 Markdown 的习惯一致。
 */
export async function insertImages(
  files: File[],
  editor: EditorAdapter,
  from: number,
  to: number,
  options: InsertImagesOptions = {},
): Promise<number> {
  if (!files.length) return 0;
  const upload = options.upload ?? ((blob: Blob) => storeArticleImage(blob));
  const prepare = options.prepare ?? prepareImage;
  const batch = Math.random().toString(36).slice(2, 8);
  const placeholders = files.map((_, index) => `![上传中 ${index + 1}/${files.length}...](uploading-${batch}-${index})`);

  // 前后补换行，让图片单独成段（否则会和前后的文字挤在一个段落里）
  const value = editor.getValue();
  const head = value.slice(Math.max(0, from - 2), from);
  const tail = value.slice(to, to + 2);
  const before = from === 0 || head.endsWith('\n\n') ? '' : head.endsWith('\n') ? '\n' : '\n\n';
  const after = to >= value.length ? '\n' : tail.startsWith('\n\n') ? '' : tail.startsWith('\n') ? '\n' : '\n\n';
  editor.replaceRange(from, to, before + placeholders.join('\n\n') + after);

  let inserted = 0;
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const placeholder = placeholders[index];
    let replacement = '';
    try {
      let blob: Blob = file;
      try {
        blob = await prepare(file);
      } catch {
        // 解码失败就把原文件交给 PicGo，由它判断
      }
      replacement = `![${altOf(file)}](${await upload(blob)})`;
      inserted++;
    } catch (error) {
      options.onError?.(file.name || `第 ${index + 1} 张`, error instanceof Error ? error.message : String(error));
    }
    replacePlaceholder(editor, placeholder, replacement);
  }
  return inserted;
}

/** 找到占位并替换；删除时连同它后面的空行一起删掉。用户已经删了占位就什么都不做 */
function replacePlaceholder(editor: EditorAdapter, placeholder: string, replacement: string) {
  const value = editor.getValue();
  const at = value.indexOf(placeholder);
  if (at < 0) return;
  let end = at + placeholder.length;
  if (!replacement) {
    while (end < value.length && value[end] === '\n' && end - at - placeholder.length < 2) end++;
  }
  editor.replaceRange(at, end, replacement);
}
