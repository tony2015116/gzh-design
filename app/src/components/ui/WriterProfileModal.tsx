import { useEffect, useRef, useState } from 'react';
import { BookUser, Download, History, Upload, X } from 'lucide-react';
import { ProfileFeedback } from './ProfileFeedback';
import {
  DEFAULT_PROFILE,
  profileRules,
  restoreProfileVersion,
  saveProfileContent,
  setAutoLearn,
  type WriterProfileState,
} from '../../profile/writerProfile';
import { saveFile } from '../../services/saveFile';
import { confirmDialog } from './confirm';

interface WriterProfileModalProps {
  profile: WriterProfileState;
  learning: boolean;
  onRemember: (text: string) => Promise<boolean>;
  onChanged: () => void;
  onClose: () => void;
}

const formatTime = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export function WriterProfileModal({ profile, learning, onRemember, onChanged, onClose }: WriterProfileModalProps) {
  const [draft, setDraft] = useState(profile.content);
  const [showHistory, setShowHistory] = useState(false);
  const [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = draft.trim() !== profile.content.trim();

  // 后台学习或“记住”更新了档案时，没有未保存修改就同步显示最新内容
  useEffect(() => {
    if (!dirty) setDraft(profile.content);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在档案内容变化时同步
  }, [profile.content]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const save = () => {
    saveProfileContent(draft, '手动编辑');
    onChanged();
    setNotice('已保存。');
  };

  const exportFile = () => {
    void saveFile(profile.content, 'writer-profile.md', 'text/markdown;charset=utf-8');
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    if (!text.trim().startsWith('#')) {
      setNotice('这个文件不像文风档案（应以 # 标题开头）。');
      return;
    }
    saveProfileContent(text, `导入 ${file.name}`);
    onChanged();
    setNotice(`已导入 ${file.name}，原来的版本可以在历史里恢复。`);
    if (fileInput.current) fileInput.current.value = '';
  };

  const rules = profileRules(profile.content).length;

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="writer-profile-title">
      <div data-ui-surface className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] border border-white/70 bg-white shadow-[0_34px_90px_rgba(15,23,42,0.22)]">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-600 text-white"><BookUser className="h-5 w-5" /></div>
            <div>
              <h2 id="writer-profile-title" className="text-[15px] font-semibold text-slate-900">我的文风</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                所有 AI 功能和 Skill 运行前都会先读这份档案。目前记录了 {rules} 条偏好{profile.updatedAt ? `，最近更新于 ${formatTime(profile.updatedAt)}` : ''}{learning ? '，正在学习中…' : '。'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-full grid h-7 w-7 place-items-center p-0 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          <ProfileFeedback placeholder="告诉它一个偏好，例如：以后别用“赋能”“助力”这类词" onSubmit={onRemember} />

          <label className="flex items-start gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
              checked={profile.autoLearn}
              onChange={(event) => { setAutoLearn(event.target.checked); onChanged(); }}
            />
            <span>
              <strong className="text-slate-800">从我的修改中自动学习</strong>
              <br />
              采用 AI 的结果后，如果你又手动改了文字，点「复制到公众号」时会把改动交给你的 AI 服务商，从中提炼偏好写进档案（只学有规律的改动，单纯改错字不会学）。
            </span>
          </label>

          <textarea
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setNotice(''); }}
            spellCheck={false}
            className="h-80 w-full resize-y rounded-2xl border border-slate-200 px-4 py-3 font-mono text-xs leading-6 text-slate-800 outline-none focus:border-slate-400"
          />
          {notice && <p className="text-xs text-emerald-700" role="status">{notice}</p>}

          {showHistory && (
            <div className="rounded-2xl border border-slate-200">
              {profile.history.length === 0 && <p className="px-4 py-3 text-xs text-slate-400">还没有历史版本。</p>}
              {profile.history.map((version, index) => (
                <div key={`${version.at}-${index}`} className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 text-xs last:border-0">
                  <span className="text-slate-600">{formatTime(version.at)} 之前的版本 · 因「{version.reason}」被更新 · {profileRules(version.content).length} 条</span>
                  <button
                    type="button"
                    className="shrink-0 rounded-full border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:border-slate-400"
                    onClick={() => { restoreProfileVersion(index); onChanged(); setNotice('已恢复所选版本。'); }}
                  >
                    恢复
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-4">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setShowHistory((value) => !value)} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 h-[30px] py-0 text-xs text-slate-600 hover:border-slate-300">
              <History className="h-3.5 w-3.5" />历史版本（{profile.history.length}）
            </button>
            <button type="button" onClick={exportFile} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 h-[30px] py-0 text-xs text-slate-600 hover:border-slate-300">
              <Download className="h-3.5 w-3.5" />导出 writer-profile.md
            </button>
            <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 h-[30px] py-0 text-xs text-slate-600 hover:border-slate-300">
              <Upload className="h-3.5 w-3.5" />导入
            </button>
            <input ref={fileInput} type="file" accept=".md,.markdown,.txt" className="hidden" onChange={(event) => void importFile(event.target.files?.[0])} />
          </div>
          <div className="flex gap-2">
            {dirty && <button type="button" onClick={() => setDraft(profile.content)} className="rounded-full px-3 h-[30px] py-0 text-xs text-slate-500 hover:text-slate-800">撤销修改</button>}
            <button type="button" onClick={async () => { if (await confirmDialog({ title: '清空文风？', message: '清空前的版本会保留在历史里。', confirmLabel: '清空', danger: true })) { saveProfileContent(DEFAULT_PROFILE, '清空'); onChanged(); setDraft(DEFAULT_PROFILE); } }} className="rounded-full px-3 h-[30px] py-0 text-xs text-slate-500 hover:text-rose-600">清空</button>
            <button type="button" disabled={!dirty} onClick={save} className="rounded-full bg-slate-900 px-4 h-[30px] py-0 text-xs font-medium text-white hover:bg-slate-700 disabled:bg-slate-300">保存</button>
          </div>
        </div>
      </div>
    </div>
  );
}
