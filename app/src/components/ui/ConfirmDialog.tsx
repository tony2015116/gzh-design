/** 应用内确认框的界面，见 confirm.ts */
import { useEffect, useRef, useState } from 'react';
import { registerConfirmHost, type PendingConfirm } from './confirm';
import './confirm-dialog.css';

export function ConfirmHost() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    registerConfirmHost((request) => setPending((current) => { current?.resolve(false); return request; }));
    return () => registerConfirmHost(null);
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    if (!pending || !dialog) return;
    if (!dialog.open) dialog.showModal();
    // 默认焦点在「取消」上：误按回车不会执行危险操作
    cancelRef.current?.focus();
  }, [pending]);

  if (!pending) return null;
  const finish = (ok: boolean) => {
    pending.resolve(ok);
    ref.current?.close();
    setPending(null);
  };
  return (
    <dialog
      ref={ref}
      className="ui-confirm"
      aria-labelledby="ui-confirm-title"
      onCancel={(event) => { event.preventDefault(); finish(false); }}
    >
      <h2 id="ui-confirm-title">{pending.title}</h2>
      {pending.message && <p>{pending.message}</p>}
      <footer>
        <button ref={cancelRef} type="button" onClick={() => finish(false)}>{pending.cancelLabel ?? '取消'}</button>
        <button type="button" className={pending.danger ? 'is-danger' : 'is-primary'} onClick={() => finish(true)}>{pending.confirmLabel ?? '确定'}</button>
      </footer>
    </dialog>
  );
}
