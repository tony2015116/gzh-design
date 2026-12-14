import { useEffect, useRef, useState, type ReactNode, type RefObject, type UIEvent } from 'react';
import { ChevronLeft, MoreHorizontal, Share, ThumbsUp, Heart, MessageSquare, Sun, Moon } from 'lucide-react';
import { PhoneDarkLayer } from './PhoneDarkLayer';

const ACCOUNT_KEY = 'gzh_account_name';
const DARK_KEY = 'luobo_phone_dark';
/** 手机外框不缩放时的尺寸：屏幕 375 + 两侧边框 11 */
const PHONE_WIDTH = 397;
const PHONE_MAX_HEIGHT = 860;

/** 预览区比手机窄时整体等比缩小，不裁掉；高度始终撑满预览区 */
function usePhoneFit() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, height: PHONE_MAX_HEIGHT });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const scale = Math.min(1, width / PHONE_WIDTH);
      setFit({ scale, height: Math.min(PHONE_MAX_HEIGHT / scale, height / scale) });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  return { stageRef, ...fit };
}

function loadDark(): boolean {
  try { return localStorage.getItem(DARK_KEY) === '1'; } catch { return false; }
}

function loadAccountName(): string {
  try { return localStorage.getItem(ACCOUNT_KEY) || ''; } catch { return ''; }
}

interface Props {
  /** 公众号后台里填的标题（显示在正文上方，不属于正文） */
  title: string;
  author?: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

/**
 * 手机预览外框：状态栏、公众号顶栏、标题和署名、底部互动栏。
 * 只是界面，不在 #wechat-article-preview 里，复制、导出、推送都不会带上。
 */
export function PhoneFrame({ title, author, scrollRef, onScroll, children }: Props) {
  const [accountName, setAccountName] = useState(loadAccountName);
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(() => new Date());
  // 看读者开了微信深色模式时的样子（只是预览，复制、推送的还是原来的）
  const [dark, setDark] = useState(loadDark);
  const bodyRef = useRef<HTMLDivElement>(null);
  const toggleDark = (next: boolean) => {
    setDark(next);
    try { if (next) localStorage.setItem(DARK_KEY, '1'); else localStorage.removeItem(DARK_KEY); } catch { /* 只在本次生效 */ }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const saveName = (value: string) => {
    const name = value.trim();
    setAccountName(name);
    setEditing(false);
    try { localStorage.setItem(ACCOUNT_KEY, name); } catch { /* 只在本次生效 */ }
  };

  const { stageRef, scale, height } = usePhoneFit();
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const displayName = accountName || '我的公众号';

  return (
    <div ref={stageRef} className="wb-phone-stage">
    <div className="wb-phone-mode" role="radiogroup" aria-label="手机预览的颜色模式">
      <button type="button" role="radio" aria-checked={!dark} onClick={() => toggleDark(false)} title="浅色"><Sun size={13} /></button>
      <button type="button" role="radio" aria-checked={dark} onClick={() => toggleDark(true)} title="深色：读者开了微信深色模式时看到的样子"><Moon size={13} /></button>
    </div>
    <div className={`wb-phone${dark ? ' is-dark' : ''}`} aria-label="手机预览" style={{ height: `${height}px`, transform: scale < 1 ? `scale(${scale})` : undefined }}>
      <div className="wb-phone-screen">
        <div className="wb-phone-status" aria-hidden="true">
          <span>{clock}</span>
          <span className="wb-phone-island" />
          <span className="wb-phone-signal"><i /><i /><i /><i /><b /></span>
        </div>
        <div className="wb-phone-nav">
          <ChevronLeft size={20} aria-hidden="true" />
          {editing ? (
            <input
              autoFocus
              defaultValue={accountName}
              placeholder="公众号名称"
              aria-label="公众号名称"
              onBlur={(event) => saveName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveName(event.currentTarget.value);
                if (event.key === 'Escape') setEditing(false);
              }}
            />
          ) : (
            <button type="button" onClick={() => setEditing(true)} title="点击修改公众号名称（只用于预览）">{displayName}</button>
          )}
          <MoreHorizontal size={20} aria-hidden="true" />
        </div>
        <div ref={scrollRef} onScroll={onScroll} className="wb-phone-scroll">
          <header className="wb-phone-article-head">
            <h1>{title}</h1>
            <p>
              {author && <span>{author}</span>}
              <span className="wb-phone-account">{displayName}</span>
              <span>{now.getMonth() + 1}月{now.getDate()}日</span>
            </p>
          </header>
          <div className="wb-phone-content">
            <div ref={bodyRef} className="wb-phone-body">{children}</div>
            {dark && <PhoneDarkLayer hostRef={bodyRef} />}
          </div>
          <footer className="wb-phone-footer" aria-hidden="true">
            <span><Share size={15} />分享</span>
            <span><ThumbsUp size={15} />赞</span>
            <span><Heart size={15} />推荐</span>
            <span><MessageSquare size={15} />留言</span>
          </footer>
        </div>
        <div className="wb-phone-home" aria-hidden="true"><span /></div>
      </div>
    </div>
    </div>
  );
}
