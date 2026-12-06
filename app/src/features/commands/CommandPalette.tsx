import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import './command-palette.css';
import { filterCommands, type Command } from './commands';

/** 命令面板：输入几个字找到功能，回车执行。↑↓ 选择，Esc 关闭 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);
  const current = Math.min(active, Math.max(0, results.length - 1));

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const run = (command?: Command) => {
    if (!command || command.disabled) return;
    onClose();
    // 等面板关掉再执行，执行时可能要打开别的对话框
    window.setTimeout(command.run, 0);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((current + 1) % Math.max(1, results.length)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current - 1 + results.length) % Math.max(1, results.length)); }
    else if (event.key === 'Enter') { event.preventDefault(); run(results[current]); }
  };

  return (
    <dialog
      ref={dialog}
      className="command-palette"
      aria-label="命令面板"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}
    >
      <div className="command-palette-search">
        <Search size={16} />
        <input
          autoFocus
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
          placeholder="搜索功能、方案、主题色、Skill…"
          aria-label="搜索命令"
          role="combobox"
          aria-expanded="true"
          aria-controls="command-palette-list"
          aria-activedescendant={results[current] ? `command-${results[current].id}` : undefined}
        />
      </div>
      <ul ref={list} id="command-palette-list" role="listbox" className="command-palette-list">
        {results.length === 0 && <li className="command-palette-empty">没有找到「{query}」</li>}
        {results.map((command, index) => {
          const header = index === 0 || results[index - 1].group !== command.group ? command.group : '';
          return (
            <li key={command.id} role="presentation">
              {header && <div className="command-palette-group">{header}</div>}
              <div
                id={`command-${command.id}`}
                role="option"
                aria-selected={index === current}
                aria-disabled={command.disabled || undefined}
                data-index={index}
                className="command-palette-item"
                onMouseMove={() => setActive(index)}
                onClick={() => run(command)}
              >
                <span>{command.label}</span>
                {command.hint && <kbd>{command.hint}</kbd>}
              </div>
            </li>
          );
        })}
      </ul>
      <footer className="command-palette-footer">↑↓ 选择 · Enter 执行 · Esc 关闭</footer>
    </dialog>
  );
}
