import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Check, Copy, Download, FolderInput, ImagePlus, Link2, Loader2, MoreHorizontal, Pencil, Search, Trash2, Upload, X } from 'lucide-react';
import { GALLERY_DRAG_TYPE } from './dragType';
import { pickImageFiles } from '../images/insertImages';
import {
  addItems, changeGallery, exportGallery, filterItems, groupsOf, imageMarkdown, isWebUrl, kindOf, loadGallery,
  nameFromUrl, parseGalleryImport, removeItem, subscribeGallery, updateItem, type GalleryItem, type GalleryKind,
} from './galleryStore';
import { uploadToGallery } from './galleryUpload';
import { loadPicgoConfig } from '../../services/imageUpload';
import './gallery.css';

type Notice = { tone: 'ok' | 'error'; text: string } | null;

/** 每张图的「⋯」菜单：复制链接、改名、分组、删除 */
function TileMenu({ item, groups, onClose, onNotice }: { item: GalleryItem; groups: string[]; onClose: () => void; onNotice: (notice: Notice) => void }) {
  const [mode, setMode] = useState<'menu' | 'rename' | 'group' | 'delete'>('menu');
  const [name, setName] = useState(item.name);
  const [group, setGroup] = useState(item.group);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [onClose]);

  const save = (patch: Partial<Pick<GalleryItem, 'name' | 'group'>>) => {
    try {
      changeGallery((items) => updateItem(items, item.id, patch));
      onClose();
    } catch (error) {
      onNotice({ tone: 'error', text: error instanceof Error ? error.message : '没保存成功。' });
    }
  };

  return (
    <div className="gallery-menu" ref={ref} role="menu" onClick={(event) => event.stopPropagation()}>
      {mode === 'menu' && (
        <>
          <button type="button" role="menuitem" onClick={() => {
            void navigator.clipboard?.writeText(item.url).then(() => onNotice({ tone: 'ok', text: '链接已复制。' }), () => onNotice({ tone: 'error', text: '复制失败。' }));
            onClose();
          }}><Copy size={13} />复制链接</button>
          <button type="button" role="menuitem" onClick={() => setMode('rename')}><Pencil size={13} />改名</button>
          <button type="button" role="menuitem" onClick={() => setMode('group')}><FolderInput size={13} />分组</button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => setMode('delete')}><Trash2 size={13} />从图库移除</button>
        </>
      )}
      {mode === 'rename' && (
        <form onSubmit={(event) => { event.preventDefault(); save({ name }); }}>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={60} aria-label="名字" />
          <button type="submit" className="is-primary"><Check size={13} />保存</button>
        </form>
      )}
      {mode === 'group' && (
        <form onSubmit={(event) => { event.preventDefault(); save({ group }); }}>
          <input autoFocus value={group} onChange={(event) => setGroup(event.target.value)} maxLength={20} list="gallery-groups" placeholder="分组名，留空表示不分组" aria-label="分组" />
          <datalist id="gallery-groups">{groups.map((name) => <option key={name} value={name} />)}</datalist>
          <button type="submit" className="is-primary"><Check size={13} />保存</button>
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

/**
 * 图库面板：和 Agent 一样固定在窗口最右侧（窗口窄时浮在右边）。
 * 点一张图插到光标处，也可以直接拖进正文；把图片文件拖进面板就传到 PicGo 图床并收进图库。
 */
export function GalleryPanel({ onInsert, onClose }: { onInsert: (markdown: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<GalleryItem[]>(loadGallery);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<GalleryKind | 'all'>('all');
  const [group, setGroup] = useState<string | undefined>(undefined);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [adding, setAdding] = useState<'none' | 'url'>('none');
  const [urlText, setUrlText] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => subscribeGallery(() => setItems(loadGallery())), []);

  const groups = useMemo(() => groupsOf(items), [items]);
  const shown = useMemo(() => filterItems(items, { query, kind, group }), [items, query, kind, group]);
  const gifCount = useMemo(() => items.filter((item) => item.kind === 'gif').length, [items]);

  // 图库单独的图床配置（设置 → PicGo 图床）；没设就和文章配图一起
  const hostName = (loadPicgoConfig().galleryConfigName ?? '').trim();
  const hostLabel = hostName ? `PicGo 图床（配置：${hostName}）` : 'PicGo 图床';

  const upload = async (files: File[]) => {
    if (!files.length || progress) return;
    setNotice(null);
    setProgress({ done: 0, total: files.length });
    const result = await uploadToGallery(files, group ?? '', (done, total) => setProgress({ done, total }));
    setProgress(null);
    const parts = [];
    if (result.added.length) parts.push(`已收进 ${result.added.length} 张`);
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
        const result = addItems(list, urls.map((url) => ({ url, name: nameFromUrl(url), group: group ?? '', kind: kindOf(url) })));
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

  return (
    <aside
      className={`gallery-panel${dropping ? ' is-dropping' : ''}`}
      aria-label="图库"
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDropping(true); } }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false); }}
      onDrop={onDrop}
    >
      <header className="gallery-head">
        <strong>图库</strong>
        <span>{items.length} 张</span>
        <div className="gallery-head-actions">
          <button type="button" onClick={() => fileRef.current?.click()} disabled={progress !== null} title="从电脑选图片，传到 PicGo 图床"><Upload size={14} /></button>
          <button type="button" onClick={() => setAdding(adding === 'url' ? 'none' : 'url')} aria-pressed={adding === 'url'} title="收藏网上的图片地址"><Link2 size={14} /></button>
          <button type="button" onClick={doExport} disabled={!items.length} title="导出图库清单（换电脑时导入）"><Download size={14} /></button>
          <button type="button" onClick={() => importRef.current?.click()} title="导入图库清单"><ImagePlus size={14} /></button>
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
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜名字或分组" aria-label="搜索图库" />
        </label>
        <div className="gallery-chips" role="group" aria-label="筛选">
          {([['all', '全部'], ['image', '图片'], ['gif', '动图']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>{label}</button>
          ))}
          {groups.length > 0 && <span className="gallery-chip-divider" />}
          {groups.length > 0 && <button type="button" aria-pressed={group === undefined} onClick={() => setGroup(undefined)}>所有分组</button>}
          {groups.map((name) => (
            <button key={name} type="button" aria-pressed={group === name} onClick={() => setGroup(group === name ? undefined : name)}>{name}</button>
          ))}
        </div>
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
          <div className="gallery-empty"><p>没有符合条件的图片</p></div>
        ) : (
          <ul className="gallery-grid">
            {shown.map((item) => (
              <li key={item.id} className={menuId === item.id ? 'is-menu' : undefined}>
                <button
                  type="button"
                  className="gallery-tile"
                  draggable
                  onDragStart={(event) => {
                    const markdown = imageMarkdown(item);
                    event.dataTransfer.setData(GALLERY_DRAG_TYPE, markdown);
                    event.dataTransfer.setData('text/plain', markdown);
                    event.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => onInsert(imageMarkdown(item))}
                  title={`${item.name}${item.group ? ` · ${item.group}` : ''}${item.width ? ` · ${item.width}×${item.height}` : ''}\n点击插到光标处，或拖进正文`}
                >
                  <img src={item.url} alt={item.name} loading="lazy" referrerPolicy="no-referrer" draggable={false} />
                  {item.kind === 'gif' && <span className="gallery-badge">GIF</span>}
                  <span className="gallery-name">{item.name}</span>
                </button>
                <button type="button" className="gallery-more" onClick={() => setMenuId(menuId === item.id ? null : item.id)} aria-label={`${item.name} 的更多操作`} aria-expanded={menuId === item.id}>
                  <MoreHorizontal size={14} />
                </button>
                {menuId === item.id && <TileMenu item={item} groups={groups} onClose={() => setMenuId(null)} onNotice={setNotice} />}
              </li>
            ))}
          </ul>
        )}
      </div>

      {gifCount > 0 && <p className="gallery-foot">动图用「推草稿」时会变成静态图（公众号接口只收 JPG / PNG）；用「复制正文」粘贴到公众号后台的效果请实测。</p>}
      {dropping && <div className="gallery-drop">松手，传到 PicGo 图床并收进图库</div>}
    </aside>
  );
}
