import type { EmphasisConfig } from './emphasis';
import type { TypographyConfig } from './typography';
import type { ComponentStyleConfig } from './componentStyle';

export interface Theme {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  highlight: string;
  emphasis?: string;
  emphasisConfig?: EmphasisConfig;
  typographyConfig?: TypographyConfig;
  componentStyleConfig?: ComponentStyleConfig;
  gradient: string;
}

export const THEMES: Record<string, Theme> = {
  emerald: {
    id: 'emerald',
    name: '翠绿',
    primary: '#059669', // emerald-600
    secondary: '#10B981', // emerald-500
    highlight: '#FDE68A', // amber-200
    emphasis: '#CBE6D8', // jade green for minimalist inline emphasis
    gradient: 'linear-gradient(135deg, #059669, #10B981)',
  },
  ocean: {
    id: 'ocean',
    name: '海蓝',
    primary: '#2563EB', // blue-600
    secondary: '#3B82F6', // blue-500
    highlight: '#BFDBFE', // blue-200
    gradient: 'linear-gradient(135deg, #2563EB, #3B82F6)',
  },
  sunset: {
    id: 'sunset',
    name: '日落',
    primary: '#EA580C', // orange-600
    secondary: '#F97316', // orange-500
    highlight: '#FFEDD5', // orange-100
    gradient: 'linear-gradient(135deg, #EA580C, #F97316)',
  },
  royal: {
    id: 'royal',
    name: '皇家紫',
    primary: '#7C3AED', // violet-600
    secondary: '#8B5CF6', // violet-500
    highlight: '#DDD6FE', // violet-200
    gradient: 'linear-gradient(135deg, #7C3AED, #8B5CF6)',
  },
  cherry: {
    id: 'cherry',
    name: '樱桃红',
    primary: '#E11D48', // rose-600
    secondary: '#F43F5E', // rose-500
    highlight: '#FECDD3', // rose-200
    gradient: 'linear-gradient(135deg, #E11D48, #F43F5E)',
  },
  vermilion: {
    id: 'vermilion',
    name: '朱砂',
    primary: '#D9381E',
    secondary: '#EE4D33',
    highlight: '#F6D8CF',
    gradient: 'linear-gradient(135deg, #D9381E, #EE4D33)',
  }
};

export const DEFAULT_THEME = THEMES.emerald;

/* ---------------- 自定义主题色（「自己调」里任选一个颜色） ---------------- */

const CUSTOM_THEME_PREFIX = 'custom-';
const HEX = /^#?([0-9a-f]{6})$/i;

export function normalizeHex(value: string): string | null {
  const match = HEX.exec(value.trim());
  return match ? `#${match[1].toUpperCase()}` : null;
}

function mix(hex: string, target: number, amount: number): string {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `#${channels.map((value) => Math.round(value + (target - value) * amount).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function customThemeId(hex: string): string {
  const color = normalizeHex(hex) ?? DEFAULT_THEME.primary;
  return `${CUSTOM_THEME_PREFIX}${color.slice(1)}`;
}

export function isCustomThemeId(id: string): boolean {
  return id.startsWith(CUSTOM_THEME_PREFIX) && HEX.test(id.slice(CUSTOM_THEME_PREFIX.length));
}

/** 从一个主色推出整套主题色：辅色稍浅，高亮和加粗底色是很淡的同色 */
export function createCustomTheme(hex: string): Theme {
  const primary = normalizeHex(hex) ?? DEFAULT_THEME.primary;
  const secondary = mix(primary, 255, 0.18);
  return {
    id: customThemeId(primary),
    name: `自定义 ${primary}`,
    primary,
    secondary,
    highlight: mix(primary, 255, 0.78),
    emphasis: mix(primary, 255, 0.8),
    gradient: `linear-gradient(135deg, ${primary}, ${secondary})`,
  };
}

/** 按 id 找主题色：预设的十几种，或者 custom-RRGGBB 形式的自定义色 */
export function getTheme(id: string | undefined): Theme | undefined {
  if (!id) return undefined;
  if (THEMES[id]) return THEMES[id];
  if (isCustomThemeId(id)) return createCustomTheme(`#${id.slice(CUSTOM_THEME_PREFIX.length)}`);
  return undefined;
}
