import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import {
  Check, CheckSquare, Copy, Download, FolderInput, FolderPlus, ImagePlus, Link2, Loader2, MoreHorizontal, Pencil, Search, Tag, Trash2, Upload, X,
} from 'lucide-react';
import { GALLERY_DRAG_TYPE } from './dragType';
import { pickImageFiles } from '../images/insertImages';
import {
  addItems, addTagsTo, changeGallery, cleanGroup, exportGallery, filterItems, groupCounts, groupsOf, imageMarkdown, isWebUrl, kindOf,
  loadGallery, loadSavedGroups, nameFromUrl, parseGalleryImport, removeItem, removeItems, renameGroup, saveGroups, setGroupOf,
  splitTags, subscribeGallery, tagsOf, updateItem, type GalleryItem, type GalleryKind,
} from './galleryStore';
import { uploadToGallery } from './galleryUpload';
import { loadPicgoConfig } from '../../services/imageUpload';
import { useDragWidth } from '../../hooks/useDragWidth';
import './gallery.css';

type Notice = { tone: 'ok' | 'error'; text: string } | null;

/** 标签输入：回车、空格或逗号加一个，退格删最后一个；下面给常用标签 */
function TagInput({ value, onChange, suggestions, autoFocus }: { value: string[]; onChange: (tags: string[]) => void; suggestions: string[]; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const commit = (raw = text) => {
    const tags = splitTags(raw);
    if (tags.length) onChange(splitTags([...value, ...tags].join(' ')));
    setText('');
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'Enter' || event.key === ',' || event.key === '，' || event.key === ' ') && text.trim()) { event.preventDefault(); commit(); }
    else if (event.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
  };
  const rest = suggestions.filter((tag) => !value.includes(tag)).slice(0, 6);
  return (
    <div className="gallery-tags-field">
      <div className="gallery-tags-input" onClick={(event) => (event.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
        {value.map((tag) => (
          <span key={tag} className="gallery-tag-pill">#{tag}<button type="button" aria-label={`去掉标签 ${tag}`} onClick={() => onChange(value.filter((t) => t !== tag))}><X size={10} /></button></span>
        ))}
        <input
          value={text}
          autoFocus={autoFocus}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKey}
          onBlur={() => commit()}
          placeholder={value.length ? '' : '输入标签，回车添加'}
          aria-label="标签"
        />
      </div>
      {rest.length > 0 && (
        <p className="gallery-tag-sug">常用：{rest.map((tag) => <button key={tag} type="button" onClick={() => onChange(splitTags([...value, tag].join(' ')))}>{tag}</button>)}</p>
      )}
    </div>
  );
}

/** 每张图的「⋯」菜单：复制链接、编辑（名称、分组、标签）、删除 */
function TileMenu({ item, groups, tagPool, onClose, onNotice }: { item: GalleryItem; groups: string[]; tagPool: string[]; onClose: () => void; onNotice: (notice: Notice) => void }) {
  const [mode, setMode] = useState<'menu' | 'edit' | 'delete'>('menu');
  const [name, setName] = useState(item.name);
  const [group, setGroup] = useState(item.group);
  const [tags, setTags] = useState(item.tags);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [onClose]);

  const save = () => {
    try {
      changeGallery((items) => updateItem(items, item.id, { name, group, tags }));
      onClose();
    } catch (error) {
      onNotice({ tone: 'error', text: error instanceof Error ? error.message : '没保存成功。' });
    }
  };

  return (
    <div className={`gallery-menu${mode === 'edit' ? ' is-edit' : ''}`} ref={ref} role={mode === 'menu' ? 'menu' : 'dialog'} aria-label={mode === 'edit' ? '编辑图片' : undefined} onClick={(event) => event.stopPropagation()}>
      {mode === 'menu' && (
        <>
          <button type="button" role="menuitem" onClick={() => {
            void navigator.clipboard?.writeText(item.url).then(() => onNotice({ tone: 'ok', text: '链接已复制。' }), () => onNotice({ tone: 'error', text: '复制失败。' }));
            onClose();
          }}><Copy size={13} />复制链接</button>
          <button type="button" role="menuitem" onClick={() => setMode('edit')}><Pencil size={13} />编辑名称、分组和标签</button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => setMode('delete')}><Trash2 size={13} />从图库移除</button>
        </>
      )}
      {mode === 'edit' && (
        <form onSubmit={(event) => { event.preventDefault(); save(); }}>
          <strong className="gallery-menu-title">编辑图片</strong>
          <label><span className="gallery-field-head">名称</span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></label>
          <label><span className="gallery-field-head">分组<span className="gallery-hint">一张图放一个分组</span></span>
            <input value={group} onChange={(event) => setGroup(event.target.value)} maxLength={20} list="gallery-groups" placeholder="不分组" />
          </label>
          <datalist id="gallery-groups">{groups.map((option) => <option key={option} value={option} />)}</datalist>
          <div className="gallery-menu-field"><span className="gallery-field-head">标签<span className="gallery-hint">可以加多个，回车添加</span></span>
            <TagInput value={tags} onChange={setTags} suggestions={tagPool} />
          </div>
          <div className="gallery-menu-actions">
            <button type="button" onClick={onClose}>取消</button>
            <button type="submit" className="is-primary"><Check size={13} />保存</button>
          </div>
        </form>
      )}
      {mode === 'delete' && (
        <div className="gallery-menu-confirm">
          <p>只从图库清单里移除，图床上的文件不会删。</p>
          <button type="button" className="is-danger-solid" onClick={() => { changeGallery((items) => removeItem(items, item.id)); onClose(); }}>移除</button>
        </div>
      )}
    </div>
  );
}

/** 多选后底部的操作条：移到分组、加标签、删除 */
function BatchBar({ count, groups, tagPool, onGroup, onTags, onDelete, onAll, onDone }: {
  count: number;
  groups: string[];
  tagPool: string[];
  onGroup: (group: string) => void;
  onTags: (tags: string[]) => void;
  onDelete: () => void;
  onAll: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState<'group' | 'tags' | 'delete' | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const toggle = (next: 'group' | 'tags' | 'delete') => setOpen(open === next ? null : next);
  return (
    <div className="gallery-batch" role="toolbar" aria-label="批量操作">
      {open === 'group' && (
        <div className="gallery-batch-pop" role="menu">
          <button type="button" role="menuitem" onClick={() => { onGroup(''); setOpen(null); }}>不分组</button>
          {groups.map((name) => <button key={name} type="button" role="menuitem" onClick={() => { onGroup(name); setOpen(null); }}>{name}</button>)}
          <form onSubmit={(event) => { event.preventDefault(); if (cleanGroup(newGroup)) { onGroup(cleanGroup(newGroup)); setNewGroup(''); setOpen(null); } }}>
            <input value={newGroup} onChange={(event) => setNewGroup(event.target.value)} maxLength={20} placeholder="新分组名" aria-label="新分组名" />
            <button type="submit" disabled={!cleanGroup(newGroup)}>新建并移入</button>
          </form>
        </div>
      )}
      {open === 'tags' && (
        <div className="gallery-batch-pop">
          <TagInput value={tags} onChange={setTags} suggestions={tagPool} autoFocus />
          <div className="gallery-menu-actions">
            <button type="button" onClick={() => setOpen(null)}>取消</button>
            <button type="button" className="is-primary" disabled={!tags.length} onClick={() => { onTags(tags); setTags([]); setOpen(null); }}>给 {count} 张加上</button>
          </div>
        </div>
      )}
      {open === 'delete' && (
        <div className="gallery-batch-pop">
          <p>从图库清单里移除这 {count} 张？图床上的文件不会删。</p>
          <div className="gallery-menu-actions">
            <button type="button" onClick={() => setOpen(null)}>不删</button>
            <button type="button" className="is-danger-solid" onClick={() => { onDelete(); setOpen(null); }}>移除 {count} 张</button>
          </div>
        </div>
      )}
      <strong>{count ? `已选 ${count} 张` : '点图片选中'}</strong>
      <button type="button" onClick={onAll}>全选</button>
      <button type="button" disabled={!count} aria-expanded={open === 'group'} onClick={() => toggle('group')}><FolderInput size={13} />移到分组</button>
      <button type="button" disabled={!count} aria-expanded={open === 'tags'} onClick={() => toggle('tags')}><Tag size={13} />加标签</button>
      <button type="button" disabled={!count} className="is-danger" onClick={() => toggle('delete')}><Trash2 size={13} />删除</button>
      <button type="button" className="is-primary" onClick={onDone}>完成</button>
    </div>
  );
}

/**
 * 图库面板：和 Agent 一样固定在窗口最右侧（窗口窄时浮在右边），左边缘可以拖宽。
 * 点一张图插到光标处，也可以直接拖进正文；把图片文件拖进面板就传到 PicGo 图床并收进图库（放进当前分组）。
 * 分组：一张图一个；标签：一张图可以有多个。多选后可以一起移分组、加标签、删除。
 */
export function GalleryPanel({ onInsert, onClose }: { onInsert: (markdown: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<GalleryItem[]>(loadGallery);
  const [savedGroups, setSavedGroups] = useState<string[]>(loadSavedGroups);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<GalleryKind | 'all'>('all');
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [allTags, setAllTags] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [adding, setAdding] = useState<'none' | 'url'>('none');
  const [urlText, setUrlText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [dropping, setDropping] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** 新建分组 / 给当前分组改名 */
  const [groupEdit, setGroupEdit] = useState<{ mode: 'new' | 'rename'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const resize = useDragWidth({ storageKey: 'luobo_gallery_width', initial: 320, min: 300, max: 640, edge: 'left' });

  useEffect(() => subscribeGallery(() => { setItems(loadGallery()); setSavedGroups(loadSavedGroups()); }), []);

  const groups = useMemo(() => groupsOf(items, savedGroups), [items, savedGroups]);
  const counts = useMemo(() => groupCounts(items), [items]);
  const tagStats = useMemo(() => tagsOf(items), [items]);
  const tagPool = useMemo(() => tagStats.map((item) => item.tag), [tagStats]);
  // 筛选里的标签被删光了就不再筛它
  const activeTags = useMemo(() => tagFilter.filter((tag) => tagPool.includes(tag)), [tagFilter, tagPool]);
  const shown = useMemo(() => filterItems(items, { query, kind, group, tags: activeTags }), [items, query, kind, group, activeTags]);
  const gifCount = useMemo(() => items.filter((item) => item.kind === 'gif').length, [items]);
  const ungrouped = counts.get('') ?? 0;
  const TAG_LIMIT = 8;
  const visibleTags = allTags ? tagStats : tagStats.slice(0, TAG_LIMIT);

  // 图库单独的图床配置（设置 → PicGo 图床）；没设就和文章配图一起
  const hostName = (loadPicgoConfig().galleryConfigName ?? '').trim();
  const hostLabel = hostName ? `PicGo 图床（配置：${hostName}）` : 'PicGo 图床';

  const change = (fn: (list: GalleryItem[]) => GalleryItem[], ok?: string) => {
    try {
      changeGallery(fn);
      if (ok) setNotice({ tone: 'ok', text: ok });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '没保存成功。' });
    }
  };

  const upload = async (files: File[]) => {
    if (!files.length || progress) return;
    setNotice(null);
    setProgress({ done: 0, total: files.length });
    const result = await uploadToGallery(files, group ?? '', (done, total) => setProgress({ done, total }));
    setProgress(null);
    const parts = [];
    if (result.added.length) parts.push(`已收进 ${result.added.length} 张${group ? `（分组：${group}）` : ''}`);
    if (result.existed) parts.push(`${result.existed} 张已经在图库里`);
    if (result.failed.length) {
      setNotice({ tone: 'error', text: `${parts.length ? `${parts.join('，')}；` : ''}${result.failed.length} 张没传上：${result.failed[0].reason}${result.failed.length > 1 ? ' 等' : ''}。看看 PicGo 是否打开（设置 → 图床）。` });
    } else if (parts.length) {
      setNotice({ tone: 'ok', text: `${parts.join('，')}。` });
    }
  };

  const addUrls = () => {
    const urls = urlText.split(/\s+/).filter(Boolean);
    const bad = urls.filter((url) => !isWebUrl(url));
    if (!urls.length || bad.length) { setNotice({ tone: 'error', text: '要填 http:// 或 https:// 开头的图片地址，一行一个。' }); return; }
    try {
      let added = 0;
      let existed = 0;
      changeGallery((list) => {
        const result = addItems(list, urls.map((url) => ({ url, name: nameFromUrl(url), group: group ?? '', tags: activeTags, kind: kindOf(url) })));
        added = result.added.length;
        existed = result.existed;
        return result.items;
      });
      setNotice({ tone: 'ok', text: `已收进 ${added} 张${existed ? `，${existed} 张已经在图库里` : ''}。地址原样保存，不会再上传。` });
      setUrlText('');
      setAdding('none');
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '没保存成功。' });
    }
  };

  const doExport = () => {
    const blob = new Blob([exportGallery(items)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `萝卜图库-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const incoming = parseGalleryImport(await file.text());
      let added = 0;
      let existed = 0;
      changeGallery((list) => {
        const result = addItems(list, incoming);
        added = result.added.length;
        existed = result.existed;
        return result.items;
      });
      setNotice({ tone: 'ok', text: `导入了 ${added} 张${existed ? `，${existed} 张已经有了` : ''}。` });
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : '导入失败。' });
    }
  };

  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setDropping(false);
    void upload(pickImageFiles(event.dataTransfer.files));
  };

  const commitGroupEdit = () => {
    if (!groupEdit) return;
    const name = cleanGroup(groupEdit.text);
    if (groupEdit.mode === 'new') {
      if (name) { saveGroups([...savedGroups, name]); setGroup(name); }
    } else if (group) {
      if (!name || name === group) { setGroupEdit(null); return; }
      change((list) => renameGroup(list, group, name));
      saveGroups(savedGroups.map((saved) => (saved === group ? name : saved)));
      setGroup(name);
    }
    setGroupEdit(null);
  };

  const deleteGroup = () => {
    if (!group) return;
    const n = counts.get(group) ?? 0;
    change((list) => renameGroup(list, group, ''), n ? `已删除分组「${group}」，里面的 ${n} 张变成未分组。` : `已删除分组「${group}」。`);
    saveGroups(savedGroups.filter((saved) => saved !== group));
    setGroup(undefined);
  };

  const stopSelecting = () => { setSelecting(false); setSelected(new Set()); };
  const toggleSelected = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <aside
      className={`gallery-panel${dropping ? ' is-dropping' : ''}${resize.dragging ? ' is-resizing' : ''}`}
      aria-label="图库"
      style={{ '--gallery-width': `${resize.width}px` } as CSSProperties}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false); }}
      onDrop={onDrop}
    >
      <div className="gallery-resize" aria-label="调整图库宽度" title="拖动调整宽度，双击恢复默认" {...resize.handleProps} />
      <header className="gallery-head">
        <strong>图库</strong>
        <span>{items.length} 张</span>
        <div className="gallery-head-actions">
          <button type="button" onClick={() => fileRef.current?.click()} disabled={progress !== null} title={`从电脑选图片，传到 PicGo 图床${group ? `，放进「${group}」` : ''}`}><Upload size={14} /></button>
          <button type="button" onClick={() => setAdding(adding === 'url' ? 'none' : 'url')} aria-pressed={adding === 'url'} title="收藏网上的图片地址"><Link2 size={14} /></button>
          <button type="button" onClick={doExport} disabled={!items.length} title="导出图库清单（换电脑时导入）"><Download size={14} /></button>
          <button type="button" onClick={() => importRef.current?.click()} title="导入图库清单"><ImagePlus size={14} /></button>
          <button type="button" onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-pressed={selecting} disabled={!items.length} title="选择多张：一起移分组、加标签、删除"><CheckSquare size={14} /></button>
          <button type="button" onClick={onClose} aria-label="关闭图库"><X size={14} /></button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(event) => { void upload(pickImageFiles(event.target.files)); event.target.value = ''; }} />
        <input ref={importRef} type="file" accept=".json,.txt,application/json,text/plain" hidden onChange={(event) => { void doImport(event.target.files?.[0]); event.target.value = ''; }} />
      </header>

      {adding === 'url' && (
        <div className="gallery-url">
          <textarea autoFocus rows={2} value={urlText} onChange={(event) => setUrlText(event.target.value)} placeholder="图片地址，一行一个（https://…）" aria-label="图片地址" />
          <div><button type="button" onClick={() => setAdding('none')}>取消</button><button type="button" className="is-primary" onClick={addUrls} disabled={!urlText.trim()}>收进图库</button></div>
        </div>
      )}

      <div className="gallery-filters">
        <label className="gallery-search">
          <Search size={13} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜名字、分组或 #标签" aria-label="搜索图库" />
        </label>
        <div className="gallery-chips" role="group" aria-label="类型">
          {([['all', '全部'], ['image', '图片'], ['gif', '动图']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>
          ))}
        </div>
        <div className="gallery-row" role="group" aria-label="分组">
          <b>分组</b>
          <button type="button" className="gallery-chip" aria-pressed={group === undefined} onClick={() => setGroup(undefined)}>全部 <i>{items.length}</i></button>
          {groups.map((name) => (
            <button key={name} type="button" className="gallery-chip" aria-pressed={group === name} onClick={() => setGroup(group === name ? undefined : name)}>{name} <i>{counts.get(name) ?? 0}</i></button>
          ))}
          {ungrouped > 0 && groups.length > 0 && <button type="button" className="gallery-chip" aria-pressed={group === ''} onClick={() => setGroup(group === '' ? undefined : '')}>未分组 <i>{ungrouped}</i></button>}
          {groupEdit ? (
            <form className="gallery-group-edit" onSubmit={(event) => { event.preventDefault(); commitGroupEdit(); }}>
              <input autoFocus value={groupEdit.text} maxLength={20} onChange={(event) => setGroupEdit({ ...groupEdit, text: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') setGroupEdit(null); }} onBlur={commitGroupEdit} placeholder={groupEdit.mode === 'new' ? '新分组名' : '新名字'} aria-label={groupEdit.mode === 'new' ? '新分组名' : '分组新名字'} />
            </form>
          ) : (
            <>
              <button type="button" className="gallery-chip is-add" onClick={() => setGroupEdit({ mode: 'new', text: '' })}><FolderPlus size={11} />新分组</button>
              {group && (
                <span className="gallery-group-tools">
                  <button type="button" onClick={() => setGroupEdit({ mode: 'rename', text: group })} title={`给「${group}」改名`} aria-label={`给分组 ${group} 改名`}><Pencil size={11} /></button>
                  <button type="button" onClick={deleteGroup} title={`删除分组「${group}」（里面的图变成未分组）`} aria-label={`删除分组 ${group}`}><Trash2 size={11} /></button>
                </span>
              )}
            </>
          )}
        </div>
        {tagStats.length > 0 && (
          <div className="gallery-row" role="group" aria-label="标签">
            <b>标签</b>
            {visibleTags.map(({ tag, count }) => {
              const on = activeTags.includes(tag);
              return (
                <button key={tag} type="button" className="gallery-chip is-tag" aria-pressed={on} title={`${count} 张`} onClick={() => setTagFilter(on ? activeTags.filter((t) => t !== tag) : [...activeTags, tag])}>#{tag}</button>
              );
            })}
            {tagStats.length > TAG_LIMIT && <button type="button" className="gallery-chip is-more" onClick={() => setAllTags(!allTags)}>{allTags ? '收起' : `更多 ${tagStats.length - TAG_LIMIT}…`}</button>}
            {activeTags.length > 0 && <button type="button" className="gallery-chip is-more" onClick={() => setTagFilter([])}>清除</button>}
          </div>
        )}
      </div>

      {progress && <div className="gallery-progress"><Loader2 size={13} className="animate-spin" />正在传到 {hostLabel}… {progress.done}/{progress.total}</div>}
      {notice && <p className={`gallery-notice is-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}

      <div className="gallery-body">
        {!items.length ? (
          <div className="gallery-empty">
            <ImagePlus size={28} />
            <p>把常用的图片、动图拖到这里</p>
            <small>会传到你的 {hostLabel}，之后点一下就能插进正文。也可以点上面的 <Link2 size={11} /> 收藏现成的图片地址。</small>
          </div>
        ) : !shown.length ? (
          <div className="gallery-empty"><p>{group !== undefined && !(counts.get(group) ?? 0) ? `「${group || '未分组'}」里还没有图：上传或拖进来的图会放进这个分组` : '没有符合条件的图片'}</p></div>
        ) : (
          <ul className={`gallery-grid${selecting ? ' is-selecting' : ''}`}>
            {shown.map((item) => {
              const isSelected = selected.has(item.id);
              return (
                <li key={item.id} className={`${menuId === item.id ? 'is-menu' : ''}${isSelected ? ' is-selected' : ''}`.trim() || undefined}>
                  <button
                    type="button"
                    className="gallery-tile"
                    draggable={!selecting}
                    aria-pressed={selecting ? isSelected : undefined}
                    onDragStart={(event) => {
                      const markdown = imageMarkdown(item);
                      event.dataTransfer.setData(GALLERY_DRAG_TYPE, markdown);
                      event.dataTransfer.setData('text/plain', markdown);
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => (selecting ? toggleSelected(item.id) : onInsert(imageMarkdown(item)))}
                    title={`${item.name}${item.group ? ` · ${item.group}` : ''}${item.tags.length ? ` · ${item.tags.map((tag) => `#${tag}`).join(' ')}` : ''}${item.width ? ` · ${item.width}×${item.height}` : ''}\n${selecting ? '点击选中 / 取消' : '点击插到光标处，或拖进正文'}`}
                  >
                    <img src={item.url} alt={item.name} loading="lazy" referrerPolicy="no-referrer" draggable={false} />
                    {item.kind === 'gif' && <span className="gallery-badge">GIF</span>}
                    {(item.group || item.tags.length > 0) && (
                      <span className="gallery-cap" aria-hidden="true">
                        {item.group && <span className="is-group">{item.group}</span>}
                        {item.tags.slice(0, 3).map((tag) => <span key={tag}>#{tag}</span>)}
                        {item.tags.length > 3 && <span>+{item.tags.length - 3}</span>}
                      </span>
                    )}
                    <span className="gallery-name">{item.name}</span>
                    {selecting && <span className={`gallery-check${isSelected ? ' is-on' : ''}`} aria-hidden="true" />}
                  </button>
                  {!selecting && (
                    <button type="button" className="gallery-more" onClick={() => setMenuId(menuId === item.id ? null : item.id)} aria-label={`${item.name} 的更多操作`} aria-expanded={menuId === item.id}>
                      <MoreHorizontal size={14} />
                    </button>
                  )}
                  {menuId === item.id && <TileMenu item={item} groups={groups} tagPool={tagPool} onClose={() => setMenuId(null)} onNotice={setNotice} />}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {selecting ? (
        <BatchBar
          count={selected.size}
          groups={groups}
          tagPool={tagPool}
          onAll={() => setSelected(new Set(shown.map((item) => item.id)))}
          onGroup={(name) => {
            if (name && !groups.includes(name)) saveGroups([...savedGroups, name]);
            change((list) => setGroupOf(list, selected, name), `已把 ${selected.size} 张${name ? `移到「${name}」` : '设为未分组'}。`);
          }}
          onTags={(tags) => change((list) => addTagsTo(list, selected, tags), `已给 ${selected.size} 张加上 ${tags.map((tag) => `#${tag}`).join(' ')}。`)}
          onDelete={() => { change((list) => removeItems(list, selected), `已从图库移除 ${selected.size} 张。`); setSelected(new Set()); }}
          onDone={stopSelecting}
        />
      ) : gifCount > 0 && <p className="gallery-foot">动图用「推草稿」时会变成静态图（公众号接口只收 JPG / PNG）；用「复制正文」粘贴到公众号后台的效果请实测。</p>}
      {dropping && <div className="gallery-drop">松手，传到 PicGo 图床并收进图库{group ? `（放进「${group}」）` : ''}</div>}
    </aside>
  );
}
