import { useEffect, useState, type ReactNode, type RefObject, type UIEvent } from 'react';
import { ChevronLeft, MoreHorizontal, Share, ThumbsUp, Heart, MessageSquare } from 'lucide-react';

const ACCOUNT_KEY = 'gzh_account_name';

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

  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const displayName = accountName || '我的公众号';

  return (
    <div className="wb-phone" aria-label="手机预览">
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
          {children}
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
  );
}
