import { useCallback, useState } from 'react';
import type { ToastAction, ToastItem, ToastTone } from '../../components/ui/ToastStack';

export interface ToastOptions {
  /** 提示条上的按钮，比如「撤销」；点了之后提示条自动关掉 */
  action?: ToastAction;
  /** 停留多久（毫秒），默认 3.6 秒；带撤销的提示留久一点 */
  duration?: number;
}

/** 工作台底部的提示条：push 一条，3.6 秒后自动消失 */
export function useToasts() {
  const [toastItems, setToastItems] = useState<ToastItem[]>([]);
  const dismissToast = useCallback((id: string) => {
    setToastItems((current) => current.filter((item) => item.id !== id));
  }, []);

  // 引用保持不变，可以放进 effect 的依赖里
  const pushToast = useCallback((tone: ToastTone, title: string, message?: string, options: ToastOptions = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToastItems((current) => [...current, { id, tone, title, message, action: options.action }]);
    window.setTimeout(() => {
      setToastItems((current) => current.filter((item) => item.id !== id));
    }, options.duration ?? (options.action ? 6000 : 3600));
    return id;
  }, []);
  return { toastItems, dismissToast, pushToast };
}
