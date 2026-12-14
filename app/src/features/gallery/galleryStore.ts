/**
 * 图库：常用的图片和动图。
 *
 * 图本身放在作者的 PicGo 图床上，萝卜只记一张清单（地址、名字、分组、尺寸），存在本机 localStorage。
 * 插进正文直接用图床地址，不用重新上传；换电脑时导出 / 导入清单，或者用「备份与恢复」一起带走。
 *
 * 这个文件只放纯函数和一个很薄的存取层，方便测试。
 */

export const GALLERY_KEY = 'gzh_gallery_v1';
export const GALLERY_EXPORT_FORMAT = 'luobo-gallery';
export const MAX_GALLERY_ITEMS = 2000;
const CHANGE_EVENT = 'gzh-gallery-change';

export type GalleryKind = 'image' | 'gif';

export interface GalleryItem {
  id: string;
  /** 图床地址（http / https） */
  url: string;
  /** 显示名，也用作插入时的图片说明 */
  name: string;
  /** 分组，空字符串表示未分组（一张图放一个分组） */
  group: string;
  /** 标签：一张图可以有多个（不带 #） */
  tags: string[];
  kind: GalleryKind;
  width?: number;
  height?: number;
  bytes?: number;
  addedAt: number;
}

export type NewGalleryItem = Omit<GalleryItem, 'id' | 'addedAt' | 'group' | 'kind' | 'tags'> & Partial<Pick<GalleryItem, 'group' | 'kind' | 'addedAt' | 'tags'>>;

export const isWebUrl = (url: string) => /^https?:\/\/\S+$/i.test(url.trim());

/** 按 MIME 或地址后缀判断是不是动图 */
export function kindOf(url: string, mime?: string): GalleryKind {
  if (mime) return mime === 'image/gif' ? 'gif' : 'image';
  return /\.gif(?:$|[?#])/i.test(url) ? 'gif' : 'image';
}

/** 文件名去掉扩展名；截图默认的 image.png 没有信息量 */
export function nameFromFile(fileName: string): string {
  const name = fileName.replace(/\.[^.]+$/, '').trim();
  return !name || /^image$/i.test(name) ? '图片' : name.slice(0, 60);
}

/** 从地址里猜个名字 */
export function nameFromUrl(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    return nameFromFile(last || '图片');
  } catch {
    return '图片';
  }
}

const cleanName = (name: string) => name.replace(/[[\]\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '图片';
export const cleanGroup = (group: string) => group.replace(/[\n\r]/g, ' ').trim().slice(0, 20);
export const MAX_TAGS = 10;
/** 标签：去掉 #、空白和逗号，最多 12 个字 */
export const cleanTag = (tag: string) => tag.replace(/^[#＃]+/, '').replace(/[\s,，、#＃]+/g, '').slice(0, 12);
/** 去重、去空、最多 MAX_TAGS 个 */
export function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const raw of tags) {
    const tag = typeof raw === 'string' ? cleanTag(raw) : '';
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}
/** 输入框里的「秋天 暖色，#开头」拆成标签 */
export const splitTags = (text: string) => cleanTags(text.split(/[\s,，、]+/));

/** 插进正文的 Markdown */
export function imageMarkdown(item: Pick<GalleryItem, 'name' | 'url'>): string {
  return `![${cleanName(item.name)}](${item.url.trim()})`;
}

function newId(): string {
  return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitize(raw: unknown): GalleryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const url = typeof item.url === 'string' ? item.url.trim() : '';
  if (!isWebUrl(url)) return null;
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : undefined);
  return {
    id: typeof item.id === 'string' && item.id ? item.id.slice(0, 64) : newId(),
    url,
    name: cleanName(typeof item.name === 'string' ? item.name : nameFromUrl(url)),
    group: cleanGroup(typeof item.group === 'string' ? item.group : ''),
    tags: cleanTags(item.tags),
    kind: item.kind === 'gif' || item.kind === 'image' ? item.kind : kindOf(url),
    width: num(item.width),
    height: num(item.height),
    bytes: num(item.bytes),
    addedAt: num(item.addedAt) ?? Date.now(),
  };
}

/** 新加的放前面（保持这一批的顺序）；同一个地址只留一份（已有的不动） */
export function addItems(current: GalleryItem[], incoming: NewGalleryItem[]): { items: GalleryItem[]; added: GalleryItem[]; existed: number } {
  const urls = new Set(current.map((item) => item.url));
  const added: GalleryItem[] = [];
  let existed = 0;
  for (const raw of incoming) {
    const item = sanitize({ ...raw, id: undefined, addedAt: raw.addedAt ?? Date.now() });
    if (!item) continue;
    if (urls.has(item.url)) { existed++; continue; }
    urls.add(item.url);
    added.push(item);
  }
  // 这一批按原顺序排在最前面
  const items = [...added, ...current];
  if (items.length > MAX_GALLERY_ITEMS) throw new Error(`图库最多放 ${MAX_GALLERY_ITEMS} 张，先删掉一些不用的。`);
  return { items, added, existed };
}

export type ItemPatch = Partial<Pick<GalleryItem, 'name' | 'group' | 'tags'>>;

function applyPatch(item: GalleryItem, patch: ItemPatch): GalleryItem {
  return {
    ...item,
    ...(patch.name !== undefined ? { name: cleanName(patch.name) } : {}),
    ...(patch.group !== undefined ? { group: cleanGroup(patch.group) } : {}),
    ...(patch.tags !== undefined ? { tags: cleanTags(patch.tags) } : {}),
  };
}

export function updateItem(current: GalleryItem[], id: string, patch: ItemPatch): GalleryItem[] {
  return current.map((item) => (item.id === id ? applyPatch(item, patch) : item));
}

export function removeItem(current: GalleryItem[], id: string): GalleryItem[] {
  return current.filter((item) => item.id !== id);
}

/* ---------- 一次改多张（多选） ---------- */
export function setGroupOf(current: GalleryItem[], ids: Iterable<string>, group: string): GalleryItem[] {
  const set = new Set(ids);
  return current.map((item) => (set.has(item.id) ? applyPatch(item, { group }) : item));
}

export function addTagsTo(current: GalleryItem[], ids: Iterable<string>, tags: string[]): GalleryItem[] {
  const set = new Set(ids);
  return current.map((item) => (set.has(item.id) ? applyPatch(item, { tags: [...item.tags, ...tags] }) : item));
}

export function removeItems(current: GalleryItem[], ids: Iterable<string>): GalleryItem[] {
  const set = new Set(ids);
  return current.filter((item) => !set.has(item.id));
}

/** 分组改名（新名字已存在就并过去）；改成空等于删掉分组：里面的图变成未分组 */
export function renameGroup(current: GalleryItem[], from: string, to: string): GalleryItem[] {
  const name = cleanGroup(to);
  return current.map((item) => (item.group === from ? { ...item, group: name } : item));
}

/** 分组：作者建好的（可以还没有图）加上图上用到的，按名字排序 */
export function groupsOf(items: GalleryItem[], saved: string[] = []): string[] {
  return [...new Set([...saved.map(cleanGroup), ...items.map((item) => item.group)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 每个分组有几张；'' 是未分组 */
export function groupCounts(items: GalleryItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.group, (counts.get(item.group) ?? 0) + 1);
  return counts;
}

/** 用过的标签：用得多的排前面，一样多按名字 */
export function tagsOf(items: GalleryItem[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}

export interface GalleryFilter {
  query?: string;
  kind?: GalleryKind | 'all';
  /** undefined：全部分组；''：未分组 */
  group?: string;
  /** 选中的标签：每个都要有 */
  tags?: string[];
}

export function filterItems(items: GalleryItem[], filter: GalleryFilter): GalleryItem[] {
  const words = (filter.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filter.kind && filter.kind !== 'all' && item.kind !== filter.kind) return false;
    if (filter.group !== undefined && item.group !== filter.group) return false;
    if (filter.tags?.length && !filter.tags.every((tag) => item.tags.includes(tag))) return false;
    const text = `${item.name} ${item.group} ${item.tags.map((tag) => `#${tag}`).join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/* ---------------- 导入导出 ---------------- */

export function exportGallery(items: GalleryItem[]): string {
  return JSON.stringify({ format: GALLERY_EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), items }, null, 2);
}

/** 读导出的清单（也认一行一个地址的纯文本） */
export function parseGalleryImport(text: string): NewGalleryItem[] {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('文件是空的。');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let data: unknown;
    try { data = JSON.parse(trimmed); } catch { throw new Error('不是有效的图库清单（JSON 格式不对）。'); }
    const list = Array.isArray(data) ? data : (data as { items?: unknown }).items;
    if (!Array.isArray(list)) throw new Error('不是萝卜导出的图库清单。');
    const items = list.map(sanitize).filter((item): item is GalleryItem => item !== null);
    if (!items.length) throw new Error('清单里没有可用的图片地址。');
    return items.map(({ url, name, group, tags, kind, width, height, bytes, addedAt }) => ({ url, name, group, tags, kind, width, height, bytes, addedAt }));
  }
  const urls = trimmed.split(/\s+/).filter(isWebUrl);
  if (!urls.length) throw new Error('没有找到 http(s) 图片地址。');
  return urls.map((url) => ({ url, name: nameFromUrl(url), kind: kindOf(url) }));
}

/* ---------------- 存取 ---------------- */

export function loadGallery(storage: Pick<Storage, 'getItem'> = localStorage): GalleryItem[] {
  try {
    const list = JSON.parse(storage.getItem(GALLERY_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    // 恢复备份时按 id 合并，同一个地址可能出现两次：只留第一份
    const seen = new Set<string>();
    return list.map(sanitize).filter((item): item is GalleryItem => {
      if (!item || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  } catch {
    return [];
  }
}

export function saveGallery(items: GalleryItem[], storage: Pick<Storage, 'setItem'> = localStorage) {
  try {
    storage.setItem(GALLERY_KEY, JSON.stringify(items));
  } catch {
    throw new Error('本机存储空间不够，图库没保存。');
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** 改一下就存，并通知别处（文章图片面板里也能收藏） */
export function changeGallery(change: (items: GalleryItem[]) => GalleryItem[]): GalleryItem[] {
  const next = change(loadGallery());
  saveGallery(next);
  return next;
}

/* ---------- 作者建好的分组（可以还没有图） ---------- */
export const GALLERY_GROUPS_KEY = 'gzh_gallery_groups_v1';

export function loadSavedGroups(storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  try {
    const list = JSON.parse(storage.getItem(GALLERY_GROUPS_KEY) || '[]');
    return Array.isArray(list) ? [...new Set(list.filter((name): name is string => typeof name === 'string').map(cleanGroup).filter(Boolean))].slice(0, 100) : [];
  } catch {
    return [];
  }
}

export function saveGroups(names: string[], storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage) {
  const clean = [...new Set(names.map(cleanGroup).filter(Boolean))];
  try {
    if (clean.length) storage.setItem(GALLERY_GROUPS_KEY, JSON.stringify(clean));
    else storage.removeItem(GALLERY_GROUPS_KEY);
  } catch { /* 只在本次生效 */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function subscribeGallery(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === GALLERY_KEY || event.key === GALLERY_GROUPS_KEY) listener(); };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => { window.removeEventListener(CHANGE_EVENT, listener); window.removeEventListener('storage', onStorage); };
}

/* ---------- 封面：推送时上传的封面顺手收进图库 ---------- */
export const COVER_GROUP = '封面';

/**
 * 把一张已经在图床上的封面收进图库的「封面」分组（建好这个分组）。
 * 同一个地址已经在图库里就不动；返回是不是新收进来的。存不下也不影响推送。
 */
export function keepCoverInGallery(url: string, name: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage): boolean {
  if (!isWebUrl(url)) return false;
  let added = false;
  try {
    const result = addItems(loadGallery(storage), [{ url, name: nameFromFile(name || '封面'), group: COVER_GROUP, kind: kindOf(url) }]);
    added = result.added.length > 0;
    if (added) saveGallery(result.items, storage);
    const groups = loadSavedGroups(storage);
    if (!groups.includes(COVER_GROUP)) saveGroups([...groups, COVER_GROUP], storage);
  } catch {
    return false;
  }
  return added;
}
