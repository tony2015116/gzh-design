import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, ImagePlus, Loader2, Send, X } from 'lucide-react';
import { WechatCredentialsForm } from './WechatCredentialsForm';
import { WECHAT_LIMITS, type PublishReport } from './publishChecks';
import type { ArticleMeta } from '../library/libraryModel';
import { getWechatBridge, pushToDraftBox, unwrap, type PushProgress, type PushResult } from '../../services/wechatDraft';
import { hostCover, needsHosting, readAsDataUrl } from './coverImage';
import { useLocalImageUrl } from '../images/localImages';

interface Props {
  title: string;
  meta: ArticleMeta;
  /** 正文里的图片地址，用来选封面 */
  images: string[];
  report: PublishReport;
  getPreviewElement: () => HTMLElement | null;
  onSaveMeta: (patch: ArticleMeta & { title?: string }) => void;
  onClose: () => void;
  /** 推送成功（发布的时刻：文风从作者对 AI 结果的修改里学习） */
  onPushed?: () => void;
}

/** 推送时会拦下的正文问题（标题、作者、摘要在这个窗口里改，单独检查） */
const BLOCKING = new Set(['empty', 'content-long']);
const STEP_LABEL: Record<PushProgress['step'], string> = { images: '上传正文图片', cover: '上传封面', draft: '保存草稿' };

const length = (value: string) => [...value.trim()].length;

/** 封面缩略图：本机 images/ 里的图先读出来再显示 */
function CoverThumb({ src }: { src: string }) {
  return <img src={useLocalImageUrl(src)} alt="" className="h-full w-full object-cover" />;
}

function Counter({ value, max }: { value: string; max: number }) {
  const count = length(value);
  return <span className={`text-[11px] ${count > max ? 'text-red-500' : 'text-gray-400'}`}>{count}/{max}</span>;
}

export function WechatDraftModal({ title: initialTitle, meta, images, report, getPreviewElement, onSaveMeta, onClose, onPushed }: Props) {
  const bridge = getWechatBridge();
  const [connected, setConnected] = useState(false);
  const [appId, setAppId] = useState('');
  const [title, setTitle] = useState(initialTitle);
  const [author, setAuthor] = useState(meta.author ?? '');
  const [digest, setDigest] = useState(meta.digest ?? '');
  const [sourceUrl, setSourceUrl] = useState(meta.sourceUrl ?? '');
  const [openComment, setOpenComment] = useState(meta.openComment ?? true);
  // 单独上传的封面（图床链接或本机图片）一直保留；选的正文图片被删了就换回第一张
  const [cover, setCover] = useState(meta.cover && (images.includes(meta.cover) || meta.cover.startsWith('data:') || meta.coverUploaded) ? meta.cover : images[0] ?? '');
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverNote, setCoverNote] = useState('');
  const [progress, setProgress] = useState<PushProgress | null>(null);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PushResult | null>(null);

  useEffect(() => {
    if (!bridge) return;
    unwrap(bridge.getCredentials()).then((info) => { setConnected(info.configured); setAppId(info.appId ?? ''); }).catch(() => setConnected(false));
  }, [bridge, connected]);

  // 上次推送的草稿属于当前公众号，才能覆盖
  const previousDraft = meta.draftMediaId && meta.draftAppId && meta.draftAppId === appId ? meta.draftMediaId : '';
  const [mode, setMode] = useState<'update' | 'new'>('update');
  const updating = Boolean(previousDraft) && mode === 'update';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !pushing) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, pushing]);

  const blocking = useMemo(() => report.issues.filter((issue) => BLOCKING.has(issue.id)), [report]);
  const fieldErrors = [
    !title.trim() && '标题不能为空',
    length(title) > WECHAT_LIMITS.title && `标题超过 ${WECHAT_LIMITS.title} 字`,
    length(author) > WECHAT_LIMITS.author && `作者超过 ${WECHAT_LIMITS.author} 个字`,
    length(digest) > WECHAT_LIMITS.digest && `摘要超过 ${WECHAT_LIMITS.digest} 字`,
    sourceUrl.trim() && !/^https?:\/\//i.test(sourceUrl.trim()) && '原文链接要以 http:// 或 https:// 开头',
    !cover && '还没有封面',
  ].filter(Boolean) as string[];
  const canPush = Boolean(bridge) && connected && !pushing && !coverUploading && !fieldErrors.length && !blocking.length;

  /** 本机封面传到图床；传上去就换成链接并马上记进文章，传不上去就先留在本机 */
  const hostLocalCover = async (local: string, source: Blob | string) => {
    setCoverUploading(true);
    setCoverNote('');
    const hosted = await hostCover(source);
    setCoverUploading(false);
    if (hosted.ok) {
      setCover((current) => (current === local ? hosted.url : current));
      onSaveMeta({ cover: hosted.url, coverUploaded: true });
    } else {
      setCoverNote(`图床没连上，这次封面先存在本机，推送不受影响；下次打开会再传一次。（${hosted.reason}）`);
    }
  };

  // 以前存成本机图片的封面，打开窗口时补传到图床
  useEffect(() => {
    if (needsHosting(meta.cover) && cover === meta.cover) void hostLocalCover(meta.cover, meta.cover);
    // 只在打开窗口时试一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickCoverFile = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('封面要选图片文件'); return; }
    let local: string;
    try { local = await readAsDataUrl(file); } catch { setError('读取封面图片失败'); return; }
    setCover(local);
    await hostLocalCover(local, file);
  };

  const push = async () => {
    const element = getPreviewElement();
    if (!element) { setError('找不到预览内容，请稍后再试。'); return; }
    setPushing(true);
    setError('');
    setResult(null);
    onSaveMeta({ title, author, digest, sourceUrl, openComment, cover, coverUploaded: !images.includes(cover) });
    // 上次的封面素材属于当前公众号才能复用
    const coverMedia = meta.coverMediaId && meta.coverMediaKey && meta.coverMediaAppId === appId
      ? { mediaId: meta.coverMediaId, key: meta.coverMediaKey }
      : undefined;
    try {
      const pushed = await pushToDraftBox({ element, title, author, digest, sourceUrl, openComment, cover, draftMediaId: updating ? previousDraft : undefined, appId, coverMedia, onProgress: setProgress });
      onSaveMeta({
        draftMediaId: pushed.mediaId, draftAppId: appId, draftPushedAt: Date.now(),
        coverMediaId: pushed.cover.mediaId, coverMediaKey: pushed.cover.key, coverMediaAppId: appId,
      });
      setResult(pushed);
      onPushed?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  };

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm" role="presentation">
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="wechat-draft-title" className="flex max-h-[calc(100dvh-2rem)] w-[620px] max-w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Send className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 id="wechat-draft-title" className="text-base font-semibold text-gray-900">推送到公众号草稿箱</h2>
              <p className="text-xs text-gray-400">只存进草稿箱，不会群发。发布前可以在公众号后台再看一遍。</p>
            </div>
          </div>
          <button type="button" disabled={pushing} onClick={onClose} aria-label="关闭" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40"><X className="h-5 w-5" /></button>
        </header>

        {result ? (
          <div className="space-y-4 px-6 py-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            <div>
              <p className="text-lg font-semibold text-gray-900">{result.updated ? '已更新草稿箱里的这篇' : '已存进草稿箱'}</p>
              <p className="mt-1 text-sm text-gray-500">上传了 {result.images} 张图片。打开公众号后台「内容与互动 → 草稿箱」就能看到。</p>
            </div>
            {result.notes.length > 0 && <ul className="mx-auto max-w-md space-y-1 text-left text-xs leading-5 text-gray-500">{result.notes.map((note) => <li key={note}>· {note}</li>)}</ul>}
            <div className="flex justify-center gap-2">
              <a href="https://mp.weixin.qq.com/" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"><ExternalLink className="h-4 w-4" />打开公众号后台</a>
              <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100">完成</button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <WechatCredentialsForm onReady={() => setConnected(true)} />

              {bridge && (
                <>
                  <label className="block">
                    <span className="mb-1 flex items-center justify-between text-xs font-medium text-gray-600">标题 <Counter value={title} max={WECHAT_LIMITS.title} /></span>
                    <input value={title} onChange={(event) => setTitle(event.target.value)} className={input} />
                  </label>
                  <div className="grid grid-cols-[1fr_2fr] gap-3">
                    <label className="block">
                      <span className="mb-1 flex items-center justify-between text-xs font-medium text-gray-600">作者 <Counter value={author} max={WECHAT_LIMITS.author} /></span>
                      <input value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可不填" className={input} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-gray-600">原文链接（阅读原文）</span>
                      <input value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="可不填，https://…" className={input} />
                    </label>
                  </div>
                  <label className="block">
                    <span className="mb-1 flex items-center justify-between text-xs font-medium text-gray-600">摘要 <Counter value={digest} max={WECHAT_LIMITS.digest} /></span>
                    <textarea value={digest} onChange={(event) => setDigest(event.target.value)} rows={2} placeholder="分享卡片上显示的那段话。不填就用正文前 54 个字。" className={`${input} resize-none`} />
                  </label>
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-gray-600">封面 <span className="font-normal text-gray-400">（公众号会裁成 2.35:1 和 1:1 两种比例）</span></span>
                    <div className="flex flex-wrap gap-2">
                      {[...new Set([...(cover && !images.includes(cover) ? [cover] : []), ...images])].slice(0, 12).map((src) => (
                        <button key={src.slice(0, 200)} type="button" onClick={() => setCover(src)} aria-pressed={cover === src} aria-label="选为封面" className={`h-14 w-[84px] shrink-0 overflow-hidden rounded-lg border-2 bg-gray-50 ${cover === src ? 'border-emerald-500' : 'border-transparent hover:border-gray-300'}`}>
                          <CoverThumb src={src} />
                        </button>
                      ))}
                      <label aria-disabled={coverUploading} className={`flex h-14 w-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-gray-300 text-[11px] text-gray-500 ${coverUploading ? 'cursor-wait opacity-60' : 'cursor-pointer hover:border-emerald-400 hover:text-emerald-600'}`}>
                        {coverUploading ? <><Loader2 className="h-4 w-4 animate-spin" />传到图床…</> : <><ImagePlus className="h-4 w-4" />上传封面</>}
                        <input type="file" disabled={coverUploading} accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(event) => { void pickCoverFile(event.target.files?.[0]); event.target.value = ''; }} />
                      </label>
                    </div>
                    {coverNote && <p className="mt-1.5 text-[11px] leading-4 text-amber-600">{coverNote}</p>}
                  </div>
                  {previousDraft && (
                    <fieldset className="space-y-1.5 rounded-lg border border-gray-200 px-3 py-2.5">
                      <legend className="px-1 text-xs font-medium text-gray-600">这篇文章推送过{meta.draftPushedAt ? `（${new Date(meta.draftPushedAt).toLocaleString()}）` : ''}</legend>
                      <label className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="radio" name="draft-mode" checked={mode === 'update'} onChange={() => setMode('update')} className="accent-emerald-600" />
                        覆盖上次推送的草稿<span className="text-xs text-gray-400">（草稿已删除或已发表时会自动新建）</span>
                      </label>
                      <label className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="radio" name="draft-mode" checked={mode === 'new'} onChange={() => setMode('new')} className="accent-emerald-600" />
                        新建一篇草稿
                      </label>
                    </fieldset>
                  )}
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={openComment} onChange={(event) => setOpenComment(event.target.checked)} className="h-4 w-4 accent-emerald-600" />
                    打开留言
                  </label>

                  {(blocking.length > 0 || fieldErrors.length > 0) && (
                    <ul className="space-y-1 rounded-lg bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-600">
                      {[...blocking.map((issue) => issue.title + (issue.detail ? `：${issue.detail}` : '')), ...fieldErrors].map((text) => <li key={text} className="flex gap-1.5"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{text}</li>)}
                    </ul>
                  )}
                  {error && <p className="flex gap-1.5 rounded-lg bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-600"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
                </>
              )}
            </div>

            {bridge && (
              <footer className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-3">
                <p className="text-xs text-gray-500">
                  {pushing && progress
                    ? <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />{STEP_LABEL[progress.step]}{progress.step === 'images' && progress.total > 0 ? `（${progress.done}/${progress.total}）` : '…'}</span>
                    : `正文 ${report.stats.chars.toLocaleString()} 字、${report.stats.images} 张图，图片会自动上传到公众号。`}
                </p>
                <div className="flex shrink-0 gap-2">
                  <button type="button" disabled={pushing} onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-40">取消</button>
                  <button type="button" disabled={!canPush} onClick={() => void push()} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
                    {pushing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{pushing ? '推送中…' : updating ? '更新草稿' : '推送到草稿箱'}
                  </button>
                </div>
              </footer>
            )}
          </>
        )}
      </div>
    </div>
  );
}
