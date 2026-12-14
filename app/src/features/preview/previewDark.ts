const DARK_KEY = 'luobo_phone_dark';

/** 预览深色模式开没开（手机、宽屏共用一个开关；沿用以前手机预览的存储名） */
export function loadPreviewDark(): boolean {
  try { return localStorage.getItem(DARK_KEY) === '1'; } catch { return false; }
}

export function savePreviewDark(value: boolean) {
  try { if (value) localStorage.setItem(DARK_KEY, '1'); else localStorage.removeItem(DARK_KEY); } catch { /* 只在本次生效 */ }
}
