/**
 * 应用内的确认框，替代浏览器原生的 window.confirm：
 * 样式和其他弹窗一致；在 Tauri 里也不会冒出带应用名的系统对话框。
 *
 * 用法：`if (!(await confirmDialog({ title: '清空文风？', danger: true }))) return;`
 * 需要在页面里挂一个 <ConfirmHost />（App.tsx 里已经挂了）。
 */
export interface ConfirmOptions {
  title: string;
  /** 补充说明，可以多行 */
  message?: string;
  /** 确认按钮的文字，默认「确定」 */
  confirmLabel?: string;
  cancelLabel?: string;
  /** 删除、清空这类操作：确认按钮用红色 */
  danger?: boolean;
}

export interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

let opener: ((request: PendingConfirm) => void) | null = null;

/** ConfirmHost 挂上 / 卸下时调用 */
export function registerConfirmHost(open: ((request: PendingConfirm) => void) | null) {
  opener = open;
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    // 没挂 ConfirmHost（比如测试环境）时退回原生确认框，不让操作卡住
    if (!opener) { resolve(typeof window !== 'undefined' && window.confirm([options.title, options.message].filter(Boolean).join('\n\n'))); return; }
    opener({ ...options, resolve });
  });
}
