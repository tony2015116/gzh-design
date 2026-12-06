import { useCallback, useState } from 'react';
import type { ToastItem, ToastTone } from '../../components/ui/ToastStack';

/** 工作台底部的提示条：push 一条，3.6 秒后自动消失 */
export function useToasts() {
  const [toastItems, setToastItems] = useState<ToastItem[]>([]);
  const dismissToast = useCallback((id: string) => {
    setToastItems((current) => current.filter((item) => item.id !== id));
  }, []);

  // 引用保持不变，可以放进 effect 的依赖里
  const pushToast = useCallback((tone: ToastTone, title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToastItems((current) => [...current, { id, tone, title, message }]);
    window.setTimeout(() => {
      setToastItems((current) => current.filter((item) => item.id !== id));
    }, 3600);
  }, []);
  return { toastItems, dismissToast, pushToast };
}
