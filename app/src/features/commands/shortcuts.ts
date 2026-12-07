/**
 * 工作台的全部快捷键，集中在一张表里。
 *
 * 一张表、一个监听器：不会两个组件抢同一个组合键，命令面板和按钮提示也从这张表读，
 * 提示永远和实际按键一致。
 *
 * 故意不占用编辑器里的键：Ctrl+B / I / F / Z / Y / A / D / / 等由 CodeMirror 处理，
 * 写字时它们的含义更重要。监听器跑在冒泡阶段，编辑器处理过的按键（defaultPrevented）直接放过。
 */
import { useEffect, useRef } from 'react';

export type ShortcutId =
  | 'palette'
  | 'copy'
  | 'publish'
  | 'exportImage'
  | 'aiTypeset'
  | 'settings'
  | 'library'
  | 'newArticle'
  | 'history'
  | 'cheatsheet';

export interface Binding {
  /** KeyboardEvent.key（小写）；功能键保留原样，如 F1 */
  key: string;
  mod: boolean;
  shift: boolean;
  alt?: boolean;
  label: string;
}

export const SHORTCUTS: Record<ShortcutId, Binding> = {
  palette: { key: 'k', mod: true, shift: false, label: '命令面板' },
  copy: { key: 'c', mod: true, shift: true, label: '复制到公众号' },
  publish: { key: 'p', mod: true, shift: true, label: '推送到公众号草稿箱' },
  exportImage: { key: 'e', mod: true, shift: true, label: '导出图片' },
  aiTypeset: { key: 'a', mod: true, shift: true, label: 'AI 一键排版' },
  settings: { key: ',', mod: true, shift: false, label: '工作台设置' },
  library: { key: 'o', mod: true, shift: true, label: '打开 / 收起文章栏' },
  newArticle: { key: 'n', mod: true, shift: false, label: '新建文章' },
  history: { key: 'h', mod: true, shift: true, label: '历史版本' },
  cheatsheet: { key: 'F1', mod: false, shift: false, label: '语法速查' },
};

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** 给人看的组合键：Mac 上 ⌘⇧C，其他平台 Ctrl+Shift+C */
export function formatBinding(binding: Binding, mac = IS_MAC): string {
  const key = binding.key.length === 1 ? binding.key.toUpperCase() : binding.key;
  if (mac) return `${binding.mod ? '⌘' : ''}${binding.alt ? '⌥' : ''}${binding.shift ? '⇧' : ''}${key}`;
  return [binding.mod && 'Ctrl', binding.alt && 'Alt', binding.shift && 'Shift', key].filter(Boolean).join('+');
}

export const shortcutHint = (id: ShortcutId) => formatBinding(SHORTCUTS[id]);

/** 这次按键对应哪个快捷键 */
export function matchShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, mac = IS_MAC): ShortcutId | null {
  const mod = mac ? event.metaKey : event.ctrlKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  for (const [id, binding] of Object.entries(SHORTCUTS) as Array<[ShortcutId, Binding]>) {
    if (binding.key !== key) continue;
    if (binding.mod !== mod || binding.shift !== event.shiftKey || Boolean(binding.alt) !== event.altKey) continue;
    // Mac 上 Ctrl 和 ⌘ 是两个键，带了多余的修饰键就不算
    if (mac ? event.ctrlKey : event.metaKey) continue;
    return id;
  }
  return null;
}

/**
 * 装上全局快捷键。打开着对话框（导入、推送、设置等）时不响应，免得在弹窗上又叠一层。
 * handlers 每次渲染都可以是新对象，监听器只装一次。
 */
export function useShortcuts(handlers: Partial<Record<ShortcutId, () => void>>) {
  const ref = useRef(handlers);
  useEffect(() => { ref.current = handlers; });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const id = matchShortcut(event);
      if (!id) return;
      // 已经开着弹窗（原生 dialog、aria-modal，或者铺满全屏的遮罩层）就不响应
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], .fixed.inset-0')) return;
      const handler = ref.current[id];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
