// 读取打包成 zip（.zip / .skill）的 Skill：找到 SKILL.md，并收集同目录下的文字资料作为参考。
// 用浏览器自带的 DecompressionStream 解压，不引入第三方库。只支持不加密的 stored / deflate 条目。
import type { SkillReference } from './skillFormat';

export const TEXT_EXTENSIONS = /\.(md|markdown|txt)$/i;
export const MAX_ENTRY_BYTES = 512 * 1024;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readEntries(view: DataView): ZipEntry[] {
  // 从文件末尾往前找“中央目录结束记录”（签名 0x06054b50）
  let eocd = -1;
  for (let offset = view.byteLength - 22; offset >= Math.max(0, view.byteLength - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件。');
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('zip 目录已损坏。');
    const flags = view.getUint16(cursor + 8, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const name = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + cursor + 46, nameLength));
    if (flags & 0x1) throw new Error('不支持加密的 zip 文件。');
    entries.push({
      name,
      method: view.getUint16(cursor + 10, true),
      compressedSize: view.getUint32(cursor + 20, true),
      uncompressedSize: view.getUint32(cursor + 24, true),
      localHeaderOffset: view.getUint32(cursor + 42, true),
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntryBytes(view: DataView, entry: ZipEntry): Promise<Uint8Array> {
  const local = entry.localHeaderOffset;
  const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  // 复制成独立的 ArrayBuffer，满足 Blob 的类型要求，也避免引用整个 zip 缓冲区
  const raw = new Uint8Array(view.buffer.slice(view.byteOffset + dataStart, view.byteOffset + dataStart + entry.compressedSize) as ArrayBuffer);
  let bytes: Uint8Array;
  if (entry.method === 0) {
    bytes = raw;
  } else if (entry.method === 8) {
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else {
    throw new Error(`不支持的压缩方式（${entry.method}）。`);
  }
  return bytes;
}

async function readEntryText(view: DataView, entry: ZipEntry): Promise<string> {
  return new TextDecoder().decode(await readEntryBytes(view, entry));
}

/** 单个文件超过这么大就不带进 Agent（多半是误打包的数据或视频） */
const MAX_FILE_BYTES = 16 * 1024 * 1024;

export interface ZippedSkill {
  skillMarkdown: string;
  references: SkillReference[];
  /** Skill 文件夹里的全部文件（含脚本），给 Agent 用；路径相对 Skill 根目录 */
  files: Array<{ path: string; data: Uint8Array }>;
}

export async function readSkillZip(buffer: ArrayBuffer): Promise<ZippedSkill> {
  const view = new DataView(buffer);
  const entries = readEntries(view).filter((entry) => !entry.name.endsWith('/') && !entry.name.startsWith('__MACOSX/'));
  // 取层级最浅的 SKILL.md；它所在的目录就是 Skill 根目录
  const skillEntry = entries
    .filter((entry) => /(^|\/)SKILL\.md$/i.test(entry.name))
    .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  if (!skillEntry) throw new Error('压缩包里没有找到 SKILL.md。');
  const root = skillEntry.name.slice(0, skillEntry.name.length - 'SKILL.md'.length);

  const references: SkillReference[] = [];
  for (const entry of entries) {
    if (entry === skillEntry || !entry.name.startsWith(root) || !TEXT_EXTENSIONS.test(entry.name)) continue;
    if (entry.uncompressedSize > MAX_ENTRY_BYTES) continue;
    references.push({ path: entry.name.slice(root.length), text: await readEntryText(view, entry) });
  }
  references.sort((a, b) => a.path.localeCompare(b.path));
  const files: ZippedSkill['files'] = [];
  for (const entry of entries) {
    if (!entry.name.startsWith(root) || entry.uncompressedSize > MAX_FILE_BYTES) continue;
    const path = entry.name.slice(root.length);
    if (path.split('/').some((part) => part === '..' || part.startsWith('.') || part === 'node_modules' || part === '__pycache__')) continue;
    try { files.push({ path, data: await readEntryBytes(view, entry) }); } catch { /* 读不了的条目跳过 */ }
  }
  return { skillMarkdown: await readEntryText(view, skillEntry), references, files };
}
