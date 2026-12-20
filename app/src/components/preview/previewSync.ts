// 预览用 useDeferredValue 延迟渲染；复制和导出前要等 DOM 跟上最新正文，否则可能拿到上一版内容。
export const PREVIEW_PENDING_ATTR = 'data-preview-pending';

/** 预览渲染出错时占位元素上的属性：复制、推送认出它就提示，不会把报错文字当正文复制出去 */
export const PREVIEW_ERROR_ATTR = 'data-preview-error';

export async function waitForPreviewSettled(element: HTMLElement, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (element.hasAttribute(PREVIEW_PENDING_ATTR) && Date.now() < deadline) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }
}
