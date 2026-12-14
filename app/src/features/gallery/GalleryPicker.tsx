import { useEffect, useMemo, useState } from 'react';
import { Check, ImagePlus, Search } from 'lucide-react';
import {
  COVER_GROUP, filterItems, groupCounts, groupsOf, loadGallery, loadSavedGroups, subscribeGallery, tagsOf, type GalleryItem,
} from './galleryStore';
import './gallery.css';

/**
 * 从图库里挑一张图（推送弹窗选封面用）：搜索、按分组和标签筛选，按 2.35:1 显示（和公众号封面裁切一致）。
 * 有「封面」分组时默认打开它。
 */
export function GalleryPicker({ current, onPick, onCancel }: { current?: string; onPick: (item: GalleryItem) => void; onCancel: () => void }) {
  const [items, setItems] = useState<GalleryItem[]>(loadGallery);
  const [saved, setSaved] = useState<string[]>(loadSavedGroups);
  useEffect(() => subscribeGallery(() => { setItems(loadGallery()); setSaved(loadSavedGroups()); }), []);
  const groups = useMemo(() => groupsOf(items, saved), [items, saved]);
  const counts = useMemo(() => groupCounts(items), [items]);
  const tags = useMemo(() => tagsOf(items).slice(0, 8), [items]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string | undefined>(() => ((counts.get(COVER_GROUP) ?? 0) > 0 ? COVER_GROUP : undefined));
  const [tag, setTag] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(() => items.find((item) => item.url === current)?.id ?? null);
  const shown = useMemo(() => filterItems(items, { query, group, tags: tag ? [tag] : [] }), [items, query, group, tag]);
  const pick = (id: string | null) => { const item = items.find((entry) => entry.id === id); if (item) onPick(item); };

  return (
    <div className="gallery-picker" role="dialog" aria-label="从图库选封面" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }}>
      <div className="gallery-picker-top">
        <strong>从图库选封面</strong>
        <label className="gallery-search">
          <Search size={13} />
          <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜名字、分组或 #标签" aria-label="搜索图库" />
        </label>
      </div>
      {items.length > 0 && (
        <div className="gallery-picker-chips" role="group" aria-label="筛选">
          <button type="button" className="gallery-chip" aria-pressed={group === undefined} onClick={() => setGroup(undefined)}>全部 <i>{items.length}</i></button>
          {groups.map((name) => (
            <button key={name} type="button" className="gallery-chip" aria-pressed={group === name} onClick={() => setGroup(group === name ? undefined : name)}>{name} <i>{counts.get(name) ?? 0}</i></button>
          ))}
          {(counts.get('') ?? 0) > 0 && groups.length > 0 && <button type="button" className="gallery-chip" aria-pressed={group === ''} onClick={() => setGroup(group === '' ? undefined : '')}>未分组 <i>{counts.get('')}</i></button>}
          {tags.map(({ tag: name }) => (
            <button key={name} type="button" className="gallery-chip is-tag" aria-pressed={tag === name} onClick={() => setTag(tag === name ? null : name)}>#{name}</button>
          ))}
        </div>
      )}
      {!items.length ? (
        <p className="gallery-picker-empty"><ImagePlus size={16} />图库还是空的。可以先用「上传封面」，传上去的封面会自动收进图库的「封面」分组。</p>
      ) : !shown.length ? (
        <p className="gallery-picker-empty">没有符合条件的图片</p>
      ) : (
        <ul className="gallery-picker-grid" role="listbox" aria-label="图库图片">
          {shown.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                aria-selected={selected === item.id}
                className={selected === item.id ? 'is-on' : undefined}
                onClick={() => setSelected(item.id)}
                onDoubleClick={() => onPick(item)}
                title={`${item.name}${item.group ? ` · ${item.group}` : ''}\n双击直接用作封面`}
              >
                <img src={item.url} alt={item.name} loading="lazy" referrerPolicy="no-referrer" />
                <span>{item.name}</span>
                {selected === item.id && <Check size={12} className="gallery-picker-check" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="gallery-picker-foot">
        <span>按 2.35:1 显示，和公众号封面的裁切一致</span>
        <button type="button" onClick={onCancel}>取消</button>
        <button type="button" className="is-primary" disabled={!selected} onClick={() => pick(selected)}>用作封面</button>
      </div>
    </div>
  );
}
