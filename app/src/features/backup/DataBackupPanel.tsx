import { useRef, useState } from 'react';
import { Download, Loader2, Upload } from 'lucide-react';
import type { BackupFile, ImportMode, ImportPlan } from './backup';
import { applyImport, exportAllData, previewImport, readBackupFile } from './backupService';

const formatBytes = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** 工作台设置 →「数据」：导出 / 导入全部数据 */
export function DataBackupPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [busy, setBusy] = useState<'export' | 'read' | 'import' | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [mode, setMode] = useState<ImportMode>('merge');
  const [plan, setPlan] = useState<ImportPlan | null>(null);

  const run = async (kind: 'export' | 'read' | 'import', job: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await job();
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };

  const exportNow = () => run('export', async () => {
    const stats = await exportAllData(includeSecrets);
    if (!stats) return;
    setMessage({ tone: 'ok', text: `已导出 ${stats.articles} 篇文章、${stats.versions} 个历史版本和 ${stats.settings} 项设置${stats.images ? `、${stats.images} 张本机图片` : ''}（${formatBytes(stats.bytes)}）。` });
  });

  const choose = (file: File | undefined) => {
    if (!file) return;
    void run('read', async () => {
      const parsed = await readBackupFile(file);
      setBackup(parsed);
      setPlan(await previewImport(parsed, mode));
    });
  };

  const changeMode = (next: ImportMode) => {
    setMode(next);
    if (backup) void previewImport(backup, next).then(setPlan);
  };

  const importNow = () => run('import', async () => {
    if (!plan) return;
    await applyImport(plan);
    setMessage({ tone: 'ok', text: '导入完成，正在重新载入…' });
    window.setTimeout(() => window.location.reload(), 600);
  });

  return (
    <div className="mb-4 space-y-4 text-[13px]">
      <p className="leading-6 text-gray-500">
        把文章（含历史版本）、风格方案、设置、文风和 Skill 导出成一个文件。可以用来备份、换电脑，或者以后升级到新版桌面端时把数据带过去。
      </p>

      <section className="space-y-2.5 rounded-xl border border-gray-200 p-3.5">
        <h4 className="text-xs font-semibold text-gray-700">导出全部数据</h4>
        <label className="flex items-start gap-2 text-xs leading-5 text-gray-600">
          <input type="checkbox" checked={includeSecrets} onChange={(event) => setIncludeSecrets(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600" />
          <span>同时导出 AI 接口密钥和 PicGo 密钥<br /><span className="text-gray-400">默认不带：备份文件可能被转发或放进网盘。只在自己的两台电脑之间搬家时再勾选。</span></span>
        </label>
        <button type="button" disabled={busy !== null} onClick={exportNow} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
          {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}导出备份文件
        </button>
        <p className="text-[11px] leading-4 text-gray-400">公众号 AppSecret 加密保存在这台电脑上，不会进入备份文件；恢复后需要重新填一次。</p>
      </section>

      <section className="space-y-2.5 rounded-xl border border-gray-200 p-3.5">
        <h4 className="text-xs font-semibold text-gray-700">从备份导入</h4>
        <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }} />
        <button type="button" disabled={busy !== null} onClick={() => fileInput.current?.click()} className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] text-gray-700 hover:bg-gray-50 disabled:opacity-40">
          {busy === 'read' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}选择备份文件
        </button>
        {backup && plan && (
          <div className="space-y-2.5 rounded-lg bg-gray-50 p-3 text-xs leading-5 text-gray-600">
            <p>
              备份于 {backup.exportedAt ? new Date(backup.exportedAt).toLocaleString() : '未知时间'}：{backup.articles.length} 篇文章、{backup.versions.length} 个历史版本、{Object.keys(backup.storage).length} 项设置
              {backup.includesSecrets ? '，含密钥' : '，不含密钥（本机已有的密钥会保留）'}。
            </p>
            <fieldset className="space-y-1">
              <label className="flex items-center gap-2"><input type="radio" name="import-mode" checked={mode === 'merge'} onChange={() => changeMode('merge')} className="accent-emerald-600" />合并：同一篇文章保留较新的，本机独有的文章不动</label>
              <label className="flex items-center gap-2"><input type="radio" name="import-mode" checked={mode === 'replace'} onChange={() => changeMode('replace')} className="accent-emerald-600" />替换：清空本机文章库，换成备份里的</label>
            </fieldset>
            <p className="text-gray-500">
              将新增 {plan.summary.added} 篇{plan.summary.updated ? `、更新 ${plan.summary.updated} 篇` : ''}{plan.summary.keptLocal ? `，${plan.summary.keptLocal} 篇本机更新、保留本机的` : ''}{plan.summary.images ? `，写回 ${plan.summary.images} 张 images 图片` : ''}；
              设置以备份为准（风格方案和 Skill {mode === 'merge' ? '合并' : '以备份为准'}）。导入后会重新载入页面。
            </p>
            {mode === 'replace' && <p className="text-red-600">替换会删除本机现有的全部文章和历史版本，建议先导出一份备份。</p>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busy !== null} onClick={() => { setBackup(null); setPlan(null); }} className="rounded-lg px-3 h-[30px] py-0 text-gray-500 hover:bg-gray-100">取消</button>
              <button type="button" disabled={busy !== null} onClick={importNow} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium text-white disabled:opacity-40 ${mode === 'replace' ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
                {busy === 'import' && <Loader2 className="h-4 w-4 animate-spin" />}{mode === 'replace' ? '清空并导入' : '导入'}
              </button>
            </div>
          </div>
        )}
      </section>

      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-xs leading-5 ${message.tone === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</p>}
    </div>
  );
}
