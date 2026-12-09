import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plug, Plus, Trash2, X } from 'lucide-react';
import type { AgentKind, AgentMcpInfo } from './agentBridge';
import { describeMcpServer, mergeMcpServers, parseMcpConfig, type StoredMcpServer } from './agentMcp';

const EXAMPLE = `{
  "mcpServers": {
    "fetch": {
      "command": "uvx",
      "args": ["mcp-server-fetch"]
    }
  }
}`;

const NAMES: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex' };

function Toggle({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`ag-switch${on ? ' is-on' : ''}`} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

/**
 * 输入框下面的「MCP」：列出 CLI 自己配好的和萝卜里加的 MCP 服务器，可以逐个开关；
 * 可以粘贴 {"mcpServers": …} 配置添加新的。
 */
export function McpMenu({ kind, cli, own, off, active, disabled, onChangeOwn, onChangeOff, onRemoveCli }: {
  kind: AgentKind;
  /** CLI 自己配好的；还没读到是 undefined */
  cli: AgentMcpInfo[] | undefined;
  own: StoredMcpServer[];
  off: string[];
  /** 这一轮开着几个 */
  active: number;
  disabled?: boolean;
  onChangeOwn: (list: StoredMcpServer[]) => void;
  onChangeOff: (names: string[]) => void;
  /** 从 CLI 自己的配置里删除（旧版桌面端没有这个能力时不显示删除） */
  onRemoveCli?: (name: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  /** CLI 配置里的服务器：确认删除中 / 正在删 / 删失败的原因 */
  const [confirmCli, setConfirmCli] = useState<string | null>(null);
  const [removingCli, setRemovingCli] = useState<string | null>(null);
  const [cliError, setCliError] = useState<{ name: string; text: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const esc = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const ownNames = new Set(own.map((server) => server.name));
  const theirs = (cli ?? []).filter((server) => !ownNames.has(server.name));
  const offSet = new Set(off);

  const add = () => {
    try {
      const added = parseMcpConfig(text, name);
      onChangeOwn(mergeMcpServers(own, added));
      setText('');
      setName('');
      setError('');
      setAdding(false);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '配置不对。');
    }
  };

  const removeCli = async (name: string) => {
    if (!onRemoveCli) return;
    setRemovingCli(name);
    setCliError(null);
    try {
      await onRemoveCli(name);
      setConfirmCli(null);
    } catch (problem) {
      setCliError({ name, text: problem instanceof Error ? problem.message : '删除失败。' });
    } finally {
      setRemovingCli(null);
    }
  };

  const single = /^\s*\{\s*"(command|url|serverUrl)"/.test(text);

  return (
    <div className="ag-mcp-wrap" ref={rootRef}>
      <button
        type="button"
        className={`ag-chip${active ? ' is-on' : ''}`}
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="MCP 服务器：让 Agent 能调用外部工具（查资料、读文档、连其他软件）"
      >
        <Plug size={11} />MCP{active ? ` ${active}` : ''}<ChevronDown size={10} />
      </button>
      {open && (
        <div className="ag-mcp-menu" role="dialog" aria-label="MCP 服务器">
          <div className="ag-mcp-head">
            <strong>MCP 服务器</strong>
            <span>开着的服务器，Agent 每轮都能调用它的工具</span>
          </div>

          <div className="ag-mcp-group">{NAMES[kind]} 里已配置的</div>
          {cli === undefined ? (
            <div className="ag-mcp-empty">正在读取…</div>
          ) : theirs.length ? theirs.map((server) => (
            <div key={server.name}>
              <div className={`ag-mcp-row${server.disabled ? ' is-muted' : ''}`}>
                <div className="ag-mcp-text">
                  <strong>{server.name}</strong>
                  <em className={confirmCli === server.name ? 'is-wrap' : undefined}>{confirmCli === server.name ? `从 ${NAMES[kind]} 的配置里删除？终端里的 ${kind} 也会用不了它` : server.disabled ? `在 ${kind} 的配置里已停用` : server.detail || '—'}</em>
                </div>
                {confirmCli === server.name ? (
                  <>
                    <button type="button" className="ag-mcp-danger" disabled={removingCli !== null} onClick={() => void removeCli(server.name)}>{removingCli === server.name ? '删除中…' : '删除'}</button>
                    <button type="button" className="ag-mcp-icon" disabled={removingCli !== null} onClick={() => { setConfirmCli(null); setCliError(null); }} aria-label="取消"><X size={12} /></button>
                  </>
                ) : (
                  <>
                    {onRemoveCli && (
                      <button type="button" className="ag-mcp-icon" onClick={() => { setConfirmCli(server.name); setCliError(null); }} aria-label={`从 ${NAMES[kind]} 删除 ${server.name}`} title={`从 ${NAMES[kind]} 的配置里删除`}><Trash2 size={12} /></button>
                    )}
                    <Toggle
                      on={!server.disabled && !offSet.has(server.name)}
                      label={`${server.name} 开关`}
                      disabled={server.disabled}
                      onChange={(on) => onChangeOff(on ? off.filter((item) => item !== server.name) : [...off, server.name])}
                    />
                  </>
                )}
              </div>
              {cliError?.name === server.name && <p className="ag-mcp-error" role="alert">{cliError.text}</p>}
            </div>
          )) : (
            <div className="ag-mcp-empty">没有。用 <code>{kind} mcp add</code> 配过的服务器会出现在这里。</div>
          )}

          <div className="ag-mcp-group">萝卜里添加的<span>Claude 和 Codex 都能用</span></div>
          {own.length ? own.map((server) => (
            <div key={server.name} className="ag-mcp-row">
              <div className="ag-mcp-text">
                <strong>{server.name}</strong>
                <em>{kind === 'codex' && server.type === 'sse' ? 'Codex 不支持 SSE，只给 Claude 用' : describeMcpServer(server)}</em>
              </div>
              {confirmRemove === server.name ? (
                <>
                  <button type="button" className="ag-mcp-danger" onClick={() => { onChangeOwn(own.filter((item) => item.name !== server.name)); setConfirmRemove(null); }}>删除</button>
                  <button type="button" className="ag-mcp-icon" onClick={() => setConfirmRemove(null)} aria-label="取消"><X size={12} /></button>
                </>
              ) : (
                <>
                  <button type="button" className="ag-mcp-icon" onClick={() => setConfirmRemove(server.name)} aria-label={`删除 ${server.name}`} title="删除"><Trash2 size={12} /></button>
                  <Toggle on={server.enabled} label={`${server.name} 开关`} onChange={(on) => onChangeOwn(own.map((item) => (item.name === server.name ? { ...item, enabled: on } : item)))} />
                </>
              )}
            </div>
          )) : !adding && <div className="ag-mcp-empty">还没有。</div>}

          {adding ? (
            <div className="ag-mcp-add">
              <textarea
                autoFocus
                value={text}
                onChange={(event) => { setText(event.target.value); setError(''); }}
                placeholder={`粘贴 MCP 服务器说明里的配置，比如：\n${EXAMPLE}`}
                rows={7}
                spellCheck={false}
                aria-label="MCP 配置"
              />
              {single && (
                <input value={name} onChange={(event) => { setName(event.target.value); setError(''); }} placeholder="给它起个名字（字母、数字、_ -）" aria-label="服务器名" />
              )}
              {error && <p role="alert">{error}</p>}
              <p className="ag-mcp-note">本机命令（command）会在你电脑上运行，只添加你信任的服务器。密钥只存在本机。</p>
              <div className="ag-mcp-actions">
                <button type="button" onClick={() => { setAdding(false); setError(''); }}>取消</button>
                <button type="button" className="is-primary" onClick={add} disabled={!text.trim()}>添加</button>
              </div>
            </div>
          ) : (
            <button type="button" className="ag-mcp-new" onClick={() => setAdding(true)}><Plus size={12} />添加 MCP 服务器</button>
          )}
        </div>
      )}
    </div>
  );
}
