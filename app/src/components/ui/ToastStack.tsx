import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import './toast.css';
import { splitToastMessage } from './toastMessage';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  message?: string;
  action?: ToastAction;
}

interface ToastStackProps {
  items: ToastItem[];
  onDismiss: (id: string) => void;
  position?: 'top' | 'bottom';
}

const ICONS = { success: CheckCircle2, error: AlertCircle, info: Info } as const;
const TONE_LABEL = { success: '成功', error: '出错', info: '提醒' } as const;

/**
 * 提示说明：以「· 」开头的行显示成列表，其余的行照常显示成段落。
 * 例：'· 本机图片 1 张：新传 1 张\n· 你的正文还是本机图片'
 */
function ToastMessage({ text }: { text: string }) {
  const blocks = splitToastMessage(text);
  return (
    <div className="ui-toast-message">
      {blocks.map((block, index) => (block.kind === 'p'
        ? <p key={index}>{block.text}</p>
        : <ul key={index}>{block.items.map((item, i) => <li key={i}>{item}</li>)}</ul>))}
    </div>
  );
}

/** 右下角的提示：白卡 + 左侧色条（成功绿、提醒蓝、出错红），深色界面换成深色卡 */
export function ToastStack({ items, onDismiss, position = 'top' }: ToastStackProps) {
  if (items.length === 0) return null;
  return (
    <div className={`ui-toast-stack ${position === 'bottom' ? 'is-bottom' : 'is-top'}`}>
      {items.map((item) => {
        const Icon = ICONS[item.tone] ?? Info;
        return (
          <div key={item.id} className={`ui-toast is-${item.tone}`} role={item.tone === 'error' ? 'alert' : 'status'} aria-label={`${TONE_LABEL[item.tone]}：${item.title}`}>
            <Icon className="ui-toast-icon" aria-hidden="true" />
            <div className="ui-toast-body">
              <div className="ui-toast-title">{item.title}</div>
              {item.message && <ToastMessage text={item.message} />}
            </div>
            {item.action && (
              <button type="button" className="ui-toast-action" onClick={() => { onDismiss(item.id); item.action?.run(); }}>
                {item.action.label}
              </button>
            )}
            <button type="button" onClick={() => onDismiss(item.id)} className="ui-toast-close" title="关闭通知" aria-label="关闭通知">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
