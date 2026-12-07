import { useCallback, useState } from 'react';

/** 存在本机的一个小选项（字符串枚举）；存不下就只在本次生效 */
export function usePersistedChoice<T extends string>(key: string, allowed: readonly T[], fallback: T) {
  const [value, setValueState] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored !== null && (allowed as readonly string[]).includes(stored) ? stored as T : fallback;
    } catch {
      return fallback;
    }
  });
  const setValue = useCallback((next: T) => {
    setValueState(next);
    try { localStorage.setItem(key, next); } catch { /* 只在本次生效 */ }
  }, [key]);
  return [value, setValue] as const;
}

export const LINE_NUMBERS_KEY = 'gzh_editor_line_numbers';
export const DENSITY_KEY = 'gzh_typeset_density';
export const SIDEBAR_KEY = 'gzh_sidebar';
