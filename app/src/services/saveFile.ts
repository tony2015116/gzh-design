/**
 * 把生成的文件交给用户保存：备份、Markdown、图片、方案、Skill……
 *
 * - 网页版和 Electron 版：用 <a download>（Electron 会弹出「另存为」）。
 * - Tauri 版：WebView2 里的 <a download> 行为不统一，改由 Rust 弹出「另存为」并写文件；
 *   文件内容以原始字节传过去，不经过 JSON，几十 MB 的备份也不卡。
 */
import { dataUrlToBlob } from '../features/images/uploadEmbedded';

export type SaveResult = 'saved' | 'cancelled' | 'downloaded';

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function anchorDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * data：Blob、文本，或者 data: 开头的图片地址。
 * 返回 saved（Tauri 里存好了）、cancelled（用户取消了另存为）或 downloaded（交给浏览器下载）。
 */
export async function saveFile(data: Blob | string, fileName: string, type = 'application/octet-stream'): Promise<SaveResult> {
  const blob = data instanceof Blob ? data : data.startsWith('data:') ? dataUrlToBlob(data) : new Blob([data], { type });
  if (!isTauri()) {
    anchorDownload(blob, fileName);
    return 'downloaded';
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const path = await invoke<string | null>('save_file', bytes, { headers: { 'x-file-name': encodeURIComponent(fileName) } });
  return path ? 'saved' : 'cancelled';
}
