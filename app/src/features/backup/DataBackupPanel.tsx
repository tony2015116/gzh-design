import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, FolderOpen, LifeBuoy, Loader2, RotateCcw, Upload, X } from 'lucide-react';
import type { BackupFile, ImportMode, ImportPlan } from './backup';
import { applyImport, exportAllData, previewImport, readBackupFile, reportHasProblems, restoreSnapshot } from './backupService';
import type { ExportStats, ImportReport, RestoreResult } from './backupService';
import { canOpenSnapshotDir, listSnapshots, openSnapshotDir, snapshotLabel, KEEP_SNAPSHOTS } from './snapshots';
import type { SnapshotInfo } from './snapshots';
import { getLocalImagesBridge, imagesFolder } from '../images/localImages';
import { getWorkspace, getWorkspaceBridge } from '../workspace/workspaceLibrary';
import { confirmDialog } from '../../components/ui/confirm';

const formatBytes = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** 工作台设置 →「数据」：导出 / 导入全部数据 */
const INCLUDED = [
  '文章和历史版本',
  '文件夹、待审的 AI 改动',
  '风格方案、我的版式、主题色、排版偏好',
  '文风、改文流程',
  '写作任务：自定义任务、改过的提示词',
  '图库清单（分组、标签）',
  '文章里用到的本机图片',
  'Skill 的完整文件夹（脚本、模板、图片）',
  'AI 接口、PicGo、界面设置',
];

const BY_HAND = [
  ['公众号 AppSecret', '加密存在这台电脑上，恢复后在「公众号」里重填一次；还要把新电脑的 IP 加进公众号后台的白名单。'],
  ['PicGo', '图床账号配在 PicGo 里：在新电脑装好 PicGo，用它自己的配置导出 / 导入带过去。'],
  ['Claude Code / Codex', '在新电脑上安装并登录；之前的 Agent 对话记录不会跟过去。'],
  ['工作区文件夹', '如果文章存在硬盘上的工作区文件夹里，把整个文件夹拷到新电脑，在萝卜里打开它即可。'],
];

/** 备份里有什么、换电脑后哪些要自己做：说清楚，免得换完才发现少了 */
function BackupInventory() {
  return (
    <div className="space-y-2.5">
      <section className="overflow-hidden rounded-xl border border-gray-200">
        <h4 className="bg-gray-50 px-3.5 py-2 text-xs font-semibold text-gray-700">备份文件里会有</h4>
        <ul className="grid grid-cols-1 gap-x-4 gap-y-1 px-3.5 py-2.5 text-xs leading-5 text-gray-700 sm:grid-cols-2">
          {INCLUDED.map((item) => (
            <li key={item} className="flex gap-1.5"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />{item}</li>
          ))}
          <li className="flex gap-1.5 text-gray-500"><span className="w-3.5 shrink-0 text-center font-semibold text-amber-600" aria-hidden="true">?</span>接口密钥：勾选下面「同时导出密钥」才带</li>
        </ul>
      </section>
      <section className="overflow-hidden rounded-xl border border-gray-200">
        <h4 className="bg-gray-50 px-3.5 py-2 text-xs font-semibold text-gray-700">换电脑后要自己做的</h4>
        <ul className="space-y-1 px-3.5 py-2.5 text-xs leading-5 text-gray-600">
          {BY_HAND.map(([name, text]) => (
            <li key={name} className="flex gap-1.5"><span className="shrink-0 text-gray-400" aria-hidden="true">·</span><span><b className="font-semibold text-gray-700">{name}：</b>{text}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const btn = 'flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] text-gray-700 hover:bg-gray-50 disabled:opacity-40';
const btnPrimary = 'flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40';

const copyText = async (text: string) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };

function missingText(stats: ExportStats): string {
  return stats.missing.map((item) => `${item.kind === 'image' ? '图片' : 'Skill'} ${item.name}：${item.reason}${item.usedBy.length ? `（用到它的：${item.usedBy.join('、')}）` : ''}`).join('\n');
}

function reportText(report: ImportReport): string {
  const lines = [
    `导入${reportHasProblems(report) ? '完成，有没成功的项' : '完成'}`,
    `文章：新增 ${report.articles.added}、更新 ${report.articles.updated}、保留本机 ${report.articles.keptLocal}`,
    ...report.articles.failed.map((item) => `  ✕ 《${item.title}》：${item.reason}`),
    `历史版本 ${report.versions} 个、设置 ${report.settings.written} 项${report.settings.error ? `（${report.settings.error}）` : ''}`,
    `图片：写入 ${report.images.written}、和本机一样跳过 ${report.images.same}`,
    ...report.images.renamed.map((item) => `  ${item.from} 存成了 ${item.to}`),
    ...report.images.failed.map((item) => `  ✕ ${item.name}：${item.reason}`),
    `Skill 文件夹：写入 ${report.skills.written}`,
    ...report.skills.failed.map((item) => `  ✕ ${item.name}：${item.reason}`),
    `对账：应有 ${report.check.expected.articles} 篇 / ${report.check.expected.images} 张图 / ${report.check.expected.skills} 个 Skill，实际 ${report.check.actual.articles} / ${report.check.actual.images} / ${report.check.actual.skills}`,
    `导入前的留底：${report.snapshot}`,
  ];
  return lines.join('\n');
}

const Row = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <li className="flex gap-2">
    {ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-label="成功" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-label="没成功" />}
    <span className="min-w-0">{children}</span>
  </li>
);
const Mono = ({ children }: { children: React.ReactNode }) => <code className="rounded bg-white/70 px-1 font-mono text-[11px]">{children}</code>;

/** 导入完成后的报告：看完再刷新页面 */
function ImportReportView({ report, onUndo, busy }: { report: ImportReport; onUndo: () => void; busy: boolean }) {
  const problems = reportHasProblems(report);
  const [copied, setCopied] = useState(false);
  const { check } = report;
  return (
    <div role="status" className={`space-y-2.5 rounded-lg border p-3 text-xs leading-5 ${problems ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
      <p className="text-[13px] font-semibold">{problems ? '导入完成，但有没成功的项' : '导入完成，全部成功'}</p>
      <ul className="space-y-1 text-gray-700">
        <Row ok={!report.articles.failed.length}>
          文章：新增 {report.articles.added}、更新 {report.articles.updated}{report.articles.keptLocal ? `、保留本机 ${report.articles.keptLocal}` : ''}
          {report.articles.failed.map((item) => <span key={item.title} className="block text-red-700">《{item.title}》没写进去：{item.reason}</span>)}
        </Row>
        <Row ok={!report.settings.error}>历史版本 {report.versions} 个、设置 {report.settings.written} 项{report.settings.error && <span className="block text-red-700">{report.settings.error}</span>}</Row>
        {(report.images.written + report.images.same + report.images.failed.length > 0) && (
          <Row ok={!report.images.failed.length}>
            图片：写入 {report.images.written}{report.images.same ? `、和本机一样跳过 ${report.images.same}` : ''}
            {report.images.renamed.map((item) => <span key={item.from} className="block">同名不同内容：<Mono>{item.from}</Mono> 存成了 <Mono>{item.to}</Mono>，导入的文章已跟着改</span>)}
            {report.images.failed.map((item) => <span key={item.name} className="block text-red-700"><Mono>{item.name}</Mono>：{item.reason}</span>)}
          </Row>
        )}
        {(report.skills.written + report.skills.failed.length > 0) && (
          <Row ok={!report.skills.failed.length}>
            Skill 完整文件夹：写入 {report.skills.written}
            {report.skills.failed.map((item) => <span key={item.name} className="block text-red-700">「{item.name}」：{item.reason}</span>)}
          </Row>
        )}
        <Row ok={check.actual.articles >= check.expected.articles && check.actual.images >= check.expected.images && check.actual.skills >= check.expected.skills}>
          对账：应有 {check.expected.articles} 篇 / {check.expected.images} 张图 / {check.expected.skills} 个 Skill，实际 {check.actual.articles} / {check.actual.images} / {check.actual.skills}
        </Row>
        {report.newFolder && <Row ok>文章写进了新文件夹 <Mono>{report.newFolder}</Mono>，原来的文件夹一个文件都没动</Row>}
      </ul>
      <div className="border-t border-black/10 pt-2">
        导入前的留底：<Mono>{report.snapshot}</Mono>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {canOpenSnapshotDir() && <button type="button" className={btn} onClick={() => void openSnapshotDir()}><FolderOpen className="h-4 w-4" />打开留底文件夹</button>}
          <button type="button" className={btn} disabled={busy} onClick={onUndo}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}撤销这次导入</button>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className={btn} onClick={() => void copyText(reportText(report)).then(setCopied)}>{copied ? '已复制' : '复制报告'}</button>
        <button type="button" className={btnPrimary} onClick={() => window.location.reload()}>重新载入，开始使用</button>
      </div>
    </div>
  );
}

export function DataBackupPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [busy, setBusy] = useState<'export' | 'read' | 'import' | 'pick' | 'restore' | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [exported, setExported] = useState<ExportStats | null>(null);
  const [copiedMissing, setCopiedMissing] = useState(false);
  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [mode, setMode] = useState<ImportMode>('merge');
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [newFolder, setNewFolder] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [restored, setRestored] = useState<{ name: string; result: RestoreResult } | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([]);
  const inWorkspace = Boolean(getWorkspace());
  // 导入 / 恢复过就要刷新页面：关掉设置也刷新，免得界面上还是旧数据、再存回去
  const mustReload = useRef(false);
  useEffect(() => () => { if (mustReload.current) window.location.reload(); }, []);

  const refreshSnapshots = useCallback(() => { void listSnapshots().then(setSnapshots).catch(() => setSnapshots([])); }, []);
  useEffect(() => { refreshSnapshots(); }, [refreshSnapshots]);

  const run = async (kind: NonNullable<typeof busy>, job: () => Promise<void>) => {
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
    setExported(null);
    setCopiedMissing(false);
    const stats = await exportAllData(includeSecrets);
    if (stats) setExported(stats);
  });

  const choose = (file: File | undefined) => {
    if (!file) return;
    void run('read', async () => {
      const parsed = await readBackupFile(file);
      setReport(null);
      setBackup(parsed);
      setPlan(await previewImport(parsed, mode));
    });
  };

  const changeMode = (next: ImportMode) => {
    setMode(next);
    if (backup) void previewImport(backup, next).then(setPlan);
  };

  const pickFolder = () => run('pick', async () => {
    const bridge = getWorkspaceBridge();
    if (!bridge) return;
    const picked = await bridge.pick();
    if (!picked.ok) throw new Error(picked.error);
    if (!picked.data) return;
    if (picked.data === getWorkspace()?.dir) throw new Error('这就是现在打开的文件夹，请另选一个空文件夹。');
    const data = await bridge.load(picked.data);
    if (!data.ok) throw new Error(data.error);
    if (data.data.files.length) throw new Error(`选的文件夹里已经有 ${data.data.files.length} 篇文章（.md），请选一个空文件夹。`);
    setNewFolder(picked.data);
  });

  const importNow = () => run('import', async () => {
    if (!plan) return;
    if (mode === 'newFolder' && !newFolder) throw new Error('先选一个空文件夹。');
    // 半路出错也可能已经写进去一部分（或已经换到新文件夹）：关掉设置时要刷新
    mustReload.current = mode === 'newFolder';
    try {
      const result = await applyImport(plan, mode === 'newFolder' ? { newFolder } : {});
      mustReload.current = true;
      setReport(result);
      setBackup(null);
      setPlan(null);
    } catch (error) {
      if (!/没有导入/.test(error instanceof Error ? error.message : '')) mustReload.current = true;
      throw error;
    } finally {
      refreshSnapshots();
    }
  });

  const restore = async (name: string) => {
    const where = inWorkspace ? '留底里的文章会改回留底时的样子，那次导入新增的文章移到回收站；之后自己新建的文章不动。' : '文章库会整个换回留底时的样子。';
    if (!(await confirmDialog({ title: `回到 ${snapshotLabel(name)} 导入前的样子？`, message: `${where}设置也换回那时的。留底之后在这些文章里改过的内容会被换掉。`, confirmLabel: '回到这次留底', danger: true }))) return;
    void run('restore', async () => {
      const result = await restoreSnapshot(name);
      mustReload.current = true;
      setReport(null);
      setRestored({ name, result });
    });
  };

  const imagePlan = plan?.imagePlan;
  const renamed = imagePlan ? Object.entries(imagePlan.rename) : [];
  const modes: Array<[ImportMode, React.ReactNode]> = inWorkspace
    ? [
        ['merge', <><b className="font-semibold">合并</b>（推荐）：同一篇文章保留较新的，本机独有的文章不动</>],
        ['newFolder', <><b className="font-semibold">恢复到新的空文件夹</b>：备份里的文章写进你选的新文件夹，之后萝卜打开那个文件夹；<b className="font-semibold">现在这个文件夹里的文件一个都不动</b></>],
      ]
    : [
        ['merge', <><b className="font-semibold">合并</b>（推荐）：同一篇文章保留较新的，本机独有的文章不动</>],
        ['replace', <><b className="font-semibold">替换</b>：清空这个浏览器里的文章库，换成备份里的</>],
      ];

  return (
    <div className="mb-4 space-y-4 text-[13px]">
      <p className="leading-6 text-gray-500">
        把文章（含历史版本）、风格方案、设置、文风和 Skill 导出成一个文件。可以用来备份、换电脑，或者以后升级到新版桌面端时把数据带过去。
      </p>

      <BackupInventory />

      <section className="space-y-2.5 rounded-xl border border-gray-200 p-3.5">
        <h4 className="text-xs font-semibold text-gray-700">导出全部数据</h4>
        <label className="flex items-start gap-2 text-xs leading-5 text-gray-600">
          <input type="checkbox" checked={includeSecrets} onChange={(event) => setIncludeSecrets(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600" />
          <span>同时导出 AI 接口密钥和 PicGo 密钥<br /><span className="text-gray-400">默认不带：备份文件可能被转发或放进网盘。只在自己的两台电脑之间搬家时再勾选。</span></span>
        </label>
        <button type="button" disabled={busy !== null} onClick={exportNow} className={btnPrimary}>
          {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}导出备份文件
        </button>
        <p className="text-[11px] leading-4 text-gray-400">公众号 AppSecret 加密保存在这台电脑上，不会进入备份文件；恢复后需要重新填一次。</p>
        {exported && (
          <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs leading-5 text-emerald-800">
            已导出 {exported.articles} 篇文章、{exported.versions} 个历史版本和 {exported.settings} 项设置{exported.images ? `、${exported.images} 张本机图片` : ''}{exported.skills ? `、${exported.skills} 个 Skill 的完整文件夹` : ''}（{formatBytes(exported.bytes)}）。
          </p>
        )}
        {exported && exported.missing.length > 0 && (
          <div role="alert" className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />有 {exported.missing.length} 项没放进备份</p>
            <ul className="space-y-0.5">
              {exported.missing.map((item) => (
                <li key={`${item.kind}-${item.name}`}>· {item.kind === 'image' ? <>图片 <Mono>{item.name}</Mono></> : <>Skill「{item.name}」</>}：{item.reason}{item.usedBy.length > 0 && <>，用到它的：{item.usedBy.join('、')}</>}</li>
              ))}
            </ul>
            <p>换电脑后这些会缺。处理好之后可以再导出一次。</p>
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button type="button" className={btn} onClick={() => void copyText(missingText(exported)).then(setCopiedMissing)}>{copiedMissing ? '已复制' : '复制清单'}</button>
              {getLocalImagesBridge() && exported.missing.some((item) => item.kind === 'image') && <button type="button" className={btn} onClick={() => void imagesFolder.open().catch(() => undefined)}><FolderOpen className="h-4 w-4" />打开 images 文件夹</button>}
            </div>
          </div>
        )}
      </section>

      <section className="space-y-2.5 rounded-xl border border-gray-200 p-3.5">
        <h4 className="text-xs font-semibold text-gray-700">从备份导入</h4>
        <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }} />
        {!report && !restored && (
          <button type="button" disabled={busy !== null} onClick={() => fileInput.current?.click()} className={btn}>
            {busy === 'read' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}选择备份文件
          </button>
        )}
        {backup && plan && (
          <div className="space-y-2.5 rounded-lg bg-gray-50 p-3 text-xs leading-5 text-gray-600">
            <p>
              备份于 {backup.exportedAt ? new Date(backup.exportedAt).toLocaleString() : '未知时间'}：{backup.articles.length} 篇文章、{backup.versions.length} 个历史版本、{Object.keys(backup.storage).length} 项设置
              {plan.summary.images ? `、${plan.summary.images} 张图片` : ''}{plan.summary.skills ? `、${plan.summary.skills} 个 Skill` : ''}
              {backup.includesSecrets ? '，含密钥' : '，不含密钥（本机已有的密钥会保留）'}。
            </p>
            {plan.issues && plan.issues.length > 0 && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-700">{plan.issues.map((issue) => <p key={issue}>{issue}</p>)}</div>
            )}
            <fieldset className="space-y-1.5">
              {modes.map(([value, label]) => (
                <label key={value} className="flex items-start gap-2"><input type="radio" name="import-mode" checked={mode === value} onChange={() => changeMode(value)} className="mt-1 accent-emerald-600" /><span>{label}</span></label>
              ))}
            </fieldset>
            {mode === 'newFolder' && (
              <div className="ml-6 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md border border-gray-300 bg-white px-2 py-1 text-[11.5px] text-gray-700" title={newFolder}>{newFolder || '选一个空文件夹…'}</code>
                <button type="button" className={btn} disabled={busy !== null} onClick={pickFolder}>{busy === 'pick' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" />}选择</button>
              </div>
            )}
            <p className="text-gray-500">
              将新增 {plan.summary.added} 篇{plan.summary.updated ? `、更新 ${plan.summary.updated} 篇` : ''}{plan.summary.keptLocal ? `，${plan.summary.keptLocal} 篇本机更新、保留本机的` : ''}{plan.summary.skills ? `，写回 ${plan.summary.skills} 个 Skill 的完整文件夹` : ''}；
              设置以备份为准（风格方案、我的版式和 Skill {mode === 'replace' ? '以备份为准' : '合并'}）。
            </p>
            {imagePlan && (
              <p className="text-gray-500">
                图片 {plan.summary.images} 张：{imagePlan.add.length} 张新增{imagePlan.same.length ? `；${imagePlan.same.length} 张和本机同名、内容一样，跳过` : ''}
                {renamed.length > 0 && <>；<b className="font-semibold text-amber-700">{renamed.length} 张同名但内容不同</b>（{renamed.slice(0, 2).map(([from, to]) => <span key={from}><Mono>{from}</Mono> → <Mono>{to}</Mono> </span>)}{renamed.length > 2 ? '等' : ''}），换个名字存，导入的文章跟着改过去，本机那张不动</>}。
              </p>
            )}
            {mode === 'replace' && <p className="text-red-600">替换会删除这个浏览器里现有的全部文章和历史版本。</p>}
            <p className="flex gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1.5 text-emerald-800">
              <LifeBuoy className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span><b className="font-semibold">导入前先自动留一份底</b>：现在的文章、设置和 Skill 文件夹先存到{canOpenSnapshotDir() ? '萝卜数据目录里的「导入前留底」文件夹' : '这个浏览器里'}，保留最近 {KEEP_SNAPSHOTS} 份。留底没存成就不导入。导入后不满意，可以从留底恢复。</span>
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={busy !== null} onClick={() => { setBackup(null); setPlan(null); setNewFolder(''); }} className="rounded-lg px-3 h-[30px] py-0 text-gray-500 hover:bg-gray-100">取消</button>
              <button type="button" disabled={busy !== null || (mode === 'newFolder' && !newFolder)} onClick={importNow} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium text-white disabled:opacity-40 ${mode === 'replace' ? 'bg-red-600 hover:bg-red-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}>
                {busy === 'import' && <Loader2 className="h-4 w-4 animate-spin" />}{mode === 'replace' ? '清空并导入' : mode === 'newFolder' ? '恢复到这个文件夹' : '导入'}
              </button>
            </div>
          </div>
        )}
        {report && <ImportReportView report={report} busy={busy === 'restore'} onUndo={() => void restore(report.snapshot)} />}
        {restored && (
          <div role="status" className={`space-y-2 rounded-lg border p-3 text-xs leading-5 ${restored.result.failed.length ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            <p className="text-[13px] font-semibold">已回到 {snapshotLabel(restored.name)} 导入前的样子{restored.result.failed.length ? '，有几篇没改回去' : ''}</p>
            {restored.result.switchedBack && <p>重新打开原来的文件夹 <Mono>{restored.result.switchedBack}</Mono>；导入时新建的那个文件夹没删，不要可以自己删掉。</p>}
            {restored.result.failed.map((item) => <p key={item.title} className="text-red-700">《{item.title}》：{item.reason}</p>)}
            <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={() => window.location.reload()}>重新载入</button></div>
          </div>
        )}
      </section>

      {snapshots.length > 0 && !report && !restored && (
        <section className="space-y-2 rounded-xl border border-gray-200 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-gray-700">导入前留底 <span className="font-normal text-gray-400">（最近 {KEEP_SNAPSHOTS} 份）</span></h4>
            {canOpenSnapshotDir() && <button type="button" className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700" onClick={() => void openSnapshotDir()}><FolderOpen className="h-3.5 w-3.5" />打开文件夹</button>}
          </div>
          <ul className="divide-y divide-gray-100 text-xs text-gray-600">
            {snapshots.map((item) => (
              <li key={item.name} className="flex items-center justify-between gap-2 py-1.5">
                <span>{snapshotLabel(item.name)} 导入前 <span className="text-gray-400">· {formatBytes(item.bytes)}</span></span>
                <button type="button" disabled={busy !== null} className="flex items-center gap-1 rounded-md px-2 py-0.5 text-emerald-700 hover:bg-emerald-50 disabled:opacity-40" onClick={() => void restore(item.name)}><RotateCcw className="h-3.5 w-3.5" />恢复到这时</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-xs leading-5 ${message.tone === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>{message.text}</p>}
    </div>
  );
}
