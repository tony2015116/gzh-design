/**
 * 能当图注的图片说明：空的、默认的 image、粘贴截图自动带上的文件名都不算。
 * （Markdown 写 `![](图.png)` 或 `![image](...)` 时不加图注，和以前一样。）
 */
export function imageCaption(alt: string | undefined): string {
  const text = alt?.trim() || '';
  if (!text) return '';
  if (/^(image|img|图片|图像|pasted[\s_-]?image.*|screenshot.*|截图.*)$/i.test(text)) return '';
  if (/\.(png|jpe?g|gif|webp|bmp|svg|avif|heic)$/i.test(text)) return '';
  if (/^[\w-]*\d{4}[-_]?\d{2}[-_]?\d{2}[\w-]*$/.test(text)) return ''; // PixPin_2026-12-18_19-07-43 这类截图名
  return text;
}
