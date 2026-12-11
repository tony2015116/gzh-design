import { useState } from 'react';
import { Loader2, NotebookPen } from 'lucide-react';

/** 结果窗口底部的“告诉它你的偏好”：一句话写进文风，下次所有 AI 功能都会遵守 */
export function ProfileFeedback({ placeholder, onSubmit }: { placeholder: string; onSubmit: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit(text.trim());
    setBusy(false);
    if (ok) {
      setText('');
      setDone(true);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <NotebookPen className="h-4 w-4 shrink-0 text-slate-400" />
      <input
        value={text}
        onChange={(event) => { setText(event.target.value); setDone(false); }}
        onKeyDown={(event) => { if (event.key === 'Enter') void submit(); }}
        placeholder={done ? '已记进「我的文风」，可以继续补充' : placeholder}
        className="min-w-0 flex-1 rounded-full border border-slate-200 bg-white px-3 h-[30px] py-0 text-xs outline-none focus:border-slate-400"
      />
      <button
        type="button"
        onClick={() => void submit()}
        disabled={!text.trim() || busy}
        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-300 bg-white px-3 h-[30px] py-0 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-40"
      >
        {busy && <Loader2 className="h-3 w-3 animate-spin" />}记住
      </button>
    </div>
  );
}
