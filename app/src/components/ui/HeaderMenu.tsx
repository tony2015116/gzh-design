import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export interface HeaderMenuItem {
  key: string;
  label: string;
  /** 小字说明，显示在名称下面 */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

export interface HeaderMenuSection {
  key: string;
  section: string;
}

export type HeaderMenuEntry = HeaderMenuItem | HeaderMenuSection;

const isSection = (entry: HeaderMenuEntry): entry is HeaderMenuSection => 'section' in entry;

interface HeaderMenuProps {
  label: string;
  icon?: ReactNode;
  items: HeaderMenuEntry[];
  buttonClassName?: string;
  menuClassName?: string;
  ariaLabel?: string;
}

/** 顶栏下拉菜单：点击外部 / 选择后自动关闭 */
export function HeaderMenu({ label, icon, items, buttonClassName, menuClassName = 'w-44', ariaLabel }: HeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={buttonClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        {icon}
        {label}
        <ChevronDown className={`${label ? 'ml-1.5' : ''} h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div data-ui-surface role="menu" className={`absolute right-0 z-50 mt-2 overflow-hidden rounded-xl border border-gray-100 bg-white py-1 shadow-lg ${menuClassName}`}>
          {items.map((item) => isSection(item) ? (
            <div key={item.key} className="px-3 pb-1 pt-2.5 text-[11px] font-medium tracking-wide text-gray-400 first:pt-1.5">{item.section}</div>
          ) : (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className="flex w-full items-start px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="mt-0.5 flex shrink-0">{item.icon}</span>
              <span className="min-w-0">
                <span className="block">{item.label}</span>
                {item.hint && <span className="mt-0.5 block text-xs leading-5 text-gray-400">{item.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
