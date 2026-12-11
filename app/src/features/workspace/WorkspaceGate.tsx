import { useEffect, useState, type ReactNode } from 'react';
import { FolderOpen, Loader2 } from 'lucide-react';
import { countLegacyArticles, MIGRATED_KEY, migrateToWorkspace } from './migrate';
import { getWorkspaceBridge, openWorkspace } from './workspaceLibrary';

type Phase = { kind: 'checking' } | { kind: 'gate'; error?: string } | { kind: 'working'; text: string } | { kind: 'ready' };

/**
 * 桌面版启动时先打开工作区（存文章的文件夹）再进编辑器。
 * 第一次用：让作者选一个文件夹，数据库里已有的文章可以一键搬进去（同火星编辑器的工作区）。
 * 网页版没有工作区，直接进编辑器。
 */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const bridge = getWorkspaceBridge();
  const [phase, setPhase] = useState<Phase>(bridge ? { kind: 'checking' } : { kind: 'ready' });
  const [legacy, setLegacy] = useState(0);
  const [migrate, setMigrate] = useState(true);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void (async () => {
      const recalled = await bridge.recall();
      const dir = recalled.ok ? recalled.data : null;
      if (dir) {
        try {
          await openWorkspace(dir);
          if (alive) setPhase({ kind: 'ready' });
          return;
        } catch (error) {
          if (alive) setPhase({ kind: 'gate', error: `上次的工作区打不开了：${error instanceof Error ? error.message : String(error)}` });
        }
      } else if (alive) {
        setPhase({ kind: 'gate' });
      }
      const count = await countLegacyArticles();
      if (alive) setLegacy(count);
    })();
    return () => { alive = false; };
  }, [bridge]);

  if (phase.kind === 'ready') return <>{children}</>;
  if (phase.kind === 'checking') return null;

  const choose = async () => {
    if (!bridge) return;
    const picked = await bridge.pick();
    if (!picked.ok) { setPhase({ kind: 'gate', error: picked.error }); return; }
    if (!picked.data) return;
    const dir = picked.data;
    try {
      let alreadyMigrated = false;
      try { alreadyMigrated = localStorage.getItem(MIGRATED_KEY) === dir; } catch { /* 当作没搬过 */ }
      if (migrate && legacy > 0 && !alreadyMigrated) {
        setPhase({ kind: 'working', text: '正在把文章搬进文件夹…' });
        await migrateToWorkspace(dir, bridge, (done, total) => setPhase({ kind: 'working', text: `正在把文章搬进文件夹… ${done}/${total}` }));
      }
      setPhase({ kind: 'working', text: '正在打开工作区…' });
      await openWorkspace(dir);
      setPhase({ kind: 'ready' });
    } catch (error) {
      setPhase({ kind: 'gate', error: error instanceof Error ? error.message : String(error) });
    }
  };

  const working = phase.kind === 'working';
  return (
    <div className="ws-gate">
      <div className="ws-gate-card" data-ui-surface>
        <span className="ws-gate-icon"><FolderOpen size={22} /></span>
        <h1>选一个存放文章的文件夹</h1>
        <p>文章就是这个文件夹里的 <code>.md</code> 文件，子文件夹就是文章栏里的文件夹，图片放在里面的 <code>images/</code>。可以用资源管理器、记事本、Claude Code 或 git 直接打开它们，换电脑把文件夹拷走就行。</p>
        <p className="ws-gate-muted">推送信息（作者、摘要、封面）和历史版本存在应用自己的数据目录里，不会往你的文件夹里放配置文件。可以选一个空文件夹，也可以选已经放着 .md 文件的文件夹。</p>
        {legacy > 0 && (
          <label className="ws-gate-check">
            <input type="checkbox" checked={migrate} disabled={working} onChange={(event) => setMigrate(event.target.checked)} />
            <span>
              把现有的 {legacy} 篇文章搬进这个文件夹
              <small>文件夹结构、推送信息、历史版本和 images 里的图片一起搬；应用里的原件先留着不删。</small>
            </span>
          </label>
        )}
        {phase.kind === 'gate' && phase.error && <p className="ws-gate-error" role="alert">{phase.error}</p>}
        <button type="button" className="ws-gate-primary" disabled={working} onClick={() => void choose()}>
          {working ? <><Loader2 size={16} className="animate-spin" />{phase.text}</> : <><FolderOpen size={16} />选择文件夹…</>}
        </button>
      </div>
    </div>
  );
}
