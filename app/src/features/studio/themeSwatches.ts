/**
 * 预览栏「主题」那一排色块：预设色可以删掉（隐藏），自己挑的颜色可以加进来、也可以删掉。
 * 存在本机；「恢复默认颜色」把预设色都找回来，自己加的不动。
 */
import { THEMES, normalizeHex } from '../../core/theme';

const KEY = 'luobo_theme_swatches_v1';
export const MAX_CUSTOM_SWATCHES = 12;

export interface ThemeSwatches {
  /** 删掉的预设色 id */
  hidden: string[];
  /** 自己加的颜色（#RRGGBB，大写） */
  custom: string[];
}

const EMPTY: ThemeSwatches = { hidden: [], custom: [] };

export function cleanSwatches(value: unknown): ThemeSwatches {
  if (!value || typeof value !== 'object') return EMPTY;
  const raw = value as Partial<Record<keyof ThemeSwatches, unknown>>;
  const hidden = Array.isArray(raw.hidden) ? raw.hidden.filter((id): id is string => typeof id === 'string' && id in THEMES) : [];
  const custom: string[] = [];
  for (const item of Array.isArray(raw.custom) ? raw.custom : []) {
    const hex = typeof item === 'string' ? normalizeHex(item)?.toUpperCase() : undefined;
    if (hex && !custom.includes(hex)) custom.push(hex);
    if (custom.length >= MAX_CUSTOM_SWATCHES) break;
  }
  return { hidden: [...new Set(hidden)], custom };
}

export function loadSwatches(storage: Pick<Storage, 'getItem'> = localStorage): ThemeSwatches {
  try {
    return cleanSwatches(JSON.parse(storage.getItem(KEY) || 'null'));
  } catch {
    return EMPTY;
  }
}

export function saveSwatches(value: ThemeSwatches, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): ThemeSwatches {
  const clean = cleanSwatches(value);
  try {
    if (clean.hidden.length || clean.custom.length) storage.setItem(KEY, JSON.stringify(clean));
    else storage.removeItem(KEY);
  } catch { /* 只在本次生效 */ }
  return clean;
}

/** 加一个自己的颜色（已有就不重复；满了返回 null） */
export function addCustomSwatch(value: ThemeSwatches, hex: string): ThemeSwatches | null {
  const color = normalizeHex(hex)?.toUpperCase();
  if (!color) return value;
  if (value.custom.includes(color)) return value;
  if (value.custom.length >= MAX_CUSTOM_SWATCHES) return null;
  return { ...value, custom: [...value.custom, color] };
}

export function removeSwatch(value: ThemeSwatches, swatch: { presetId?: string; hex?: string }): ThemeSwatches {
  if (swatch.presetId) return { ...value, hidden: [...new Set([...value.hidden, swatch.presetId])] };
  const hex = swatch.hex?.toUpperCase();
  return { ...value, custom: value.custom.filter((item) => item !== hex) };
}

export function restoreDefaults(value: ThemeSwatches): ThemeSwatches {
  return { ...value, hidden: [] };
}
