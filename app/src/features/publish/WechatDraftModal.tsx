import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, ImagePlus, Layers, LayoutGrid, Loader2, RotateCcw, Send, Settings, X } from 'lucide-react';
import { ipFromError } from './wechatConsole';
import { WECHAT_LIMITS, type PublishReport } from './publishChecks';
import type { ArticleMeta } from '../library/libraryModel';
import { editedInWechat, getWechatBridge, pushToDraftBox, unwrap, type DraftInfo, type PushProgress, type PushResult } from '../../services/wechatDraft';
import { hostCover, needsHosting, readAsDataUrl } from './coverImage';
import { GalleryPicker } from '../gallery/GalleryPicker';
import { COVER_GROUP, keepCoverInGallery } from '../gallery/galleryStore';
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
  /** 凭据在「设置 → 公众号」里：没填或要改时去那里（同火星编辑器，推送窗口里不再放凭据表单） */
  onOpenSettings?: () => void;
  /** 去草稿箱挑一篇来覆盖 */
  onOpenDraftBox?: () => void;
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

export function WechatDraftModal({ title: initialTitle, meta, images, report, getPreviewElement, onSaveMeta, onClose, onPushed, onOpenSettings, onOpenDraftBox }: Props) {
  const bridge = getWechatBridge();
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(Boolean(bridge));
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
  const [coverOk, setCoverOk] = useState('');
  const [pickingFromGallery, setPickingFromGallery] = useState(false);
  const [progress, setProgress] = useState<PushProgress | null>(null);
  const [pushing, setPushing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<PushResult | null>(null);

  useEffect(() => {
    if (!bridge) return;
    unwrap(bridge.getCredentials())
      .then((info) => { setConnected(info.configured); setAppId(info.appId ?? ''); })
      .catch(() => setConnected(false))
      .finally(() => setChecking(false));
  }, [bridge]);

  // 上次推送的草稿属于当前公众号，才能覆盖
  const previousDraft = meta.draftMediaId && meta.draftAppId && meta.draftAppId === appId ? meta.draftMediaId : '';
  const [mode, setMode] = useState<'update' | 'new'>('update');
  /** 要覆盖的那篇草稿现在的样子：标题、公众号里最后修改时间 */
  const [target, setTarget] = useState<DraftInfo | null>(null);
  const editedRemotely = editedInWechat(target, meta.draftPushedAt);
  const targetGone = target !== null && !target.exists;
  const updating = Boolean(previousDraft) && mode === 'update' && !targetGone;

  // 覆盖前先看一眼那篇草稿：已经不在了就新建；公众号后台改过就默认新建，免得丢掉后台的修改
  useEffect(() => {
    if (!previousDraft || !connected || !bridge?.draftInfo) return;
    let alive = true;
    void bridge.draftInfo(previousDraft).then((result) => {
      if (!alive || !result.ok) return;
      setTarget(result.data);
      if (!result.data.exists || editedInWechat(result.data, meta.draftPushedAt)) setMode('new');
    });
    return () => { alive = false; };
    // 只在连上公众号后查一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previousDraft, connected]);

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
  const hostLocalCover = async (local: string, source: Blob | string, name = '封面') => {
    setCoverUploading(true);
    setCoverNote('');
    setCoverOk('');
    const hosted = await hostCover(source);
    setCoverUploading(false);
    if (hosted.ok) {
      setCover((current) => (current === local ? hosted.url : current));
      onSaveMeta({ cover: hosted.url, coverUploaded: true });
      // 顺手收进图库的「封面」分组，下次「从图库选」就有了
      if (keepCoverInGallery(hosted.url, name)) setCoverOk(`已收进图库的「${COVER_GROUP}」分组，下次可以直接「从图库选」。`);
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
    await hostLocalCover(local, file, file.name);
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

  const input = 'h-[30px] w-full min-w-0 rounded-lg border border-gray-300 px-3 py-0 text-[13px] outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30';
  const ghost = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40';
  const sectionLabel = 'mb-2.5 text-xs font-semibold tracking-wide text-gray-500';
  const row = 'grid grid-cols-[64px_minmax(0,1fr)] items-center gap-3';
  const rowLabel = 'text-[13px] text-gray-600';
  const ipBlocked = /40164|白名单/.test(error) || Boolean(ipFromError(error));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm" role="presentation">
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="wechat-draft-title" className="flex max-h-[calc(100dvh-2rem)] w-[560px] max-w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <h2 id="wechat-draft-title" className="text-[13px] font-semibold text-gray-900">{updating ? '更新草稿' : '推送到草稿箱'}</h2>
          <button type="button" disabled={pushing} onClick={onClose} aria-label="关闭" className="rounded-lg grid h-7 w-7 place-items-center p-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40"><X className="h-5 w-5" /></button>
        </header>

        {result ? (
          <div className="space-y-4 px-6 py-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
            <div>
              <p className="text-[15px] font-semibold text-gray-900">{result.updated ? '已更新草稿箱里的这篇' : '已存进草稿箱'}</p>
              <p className="mt-1 text-[13px] text-gray-500">上传了 {result.images} 张图片。打开公众号后台「内容与互动 → 草稿箱」就能看到。</p>
            </div>
            {result.notes.length > 0 && <ul className="mx-auto max-w-md space-y-1 text-left text-xs leading-5 text-gray-500">{result.notes.map((note) => <li key={note}>· {note}</li>)}</ul>}
            <div className="flex justify-center gap-2">
              <a href="https://mp.weixin.qq.com/" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700"><ExternalLink className="h-4 w-4" />打开公众号后台</a>
              <button type="button" onClick={onClose} className="rounded-lg px-4 h-[30px] py-0 text-[13px] text-gray-600 hover:bg-gray-100">完成</button>
            </div>
          </div>
        ) : !bridge ? (
          <div className="px-5 py-6">
            <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-700">推送到草稿箱只能在桌面版里用：公众号接口不允许网页直接调用。网页版请用「复制到公众号」。</p>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-5">
              {/* 推到哪里：默认新建；推送过就默认覆盖上次那篇，说清楚，并给出改回去的路 */}
              <section className="py-4">
                <p className={sectionLabel}>推到哪里</p>
                <div className="flex items-center gap-3">
                  {updating ? (
                    <>
                      <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">覆盖</span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-gray-700" title={target?.title || undefined}>
                        {target?.title ? `「${target.title}」` : '上次推送的那篇'}
                        {target?.updateTime ? <span className="text-gray-400">（公众号里最后修改 {new Date(target.updateTime * 1000).toLocaleString()}）</span> : meta.draftPushedAt ? <span className="text-gray-400">（{new Date(meta.draftPushedAt).toLocaleString()} 推送）</span> : null}
                      </span>
                      <button type="button" className={ghost} disabled={pushing} onClick={() => setMode('new')}><RotateCcw className="h-3.5 w-3.5" />改为新建</button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 text-[13px] text-gray-500">在草稿箱里新建一篇</span>
                      {previousDraft && !targetGone
                        ? <button type="button" className={ghost} disabled={pushing} onClick={() => setMode('update')}><Layers className="h-3.5 w-3.5" />{editedRemotely ? '仍然覆盖' : '改为覆盖上次那篇'}</button>
                        : onOpenDraftBox && <button type="button" className={ghost} disabled={pushing || !connected} onClick={onOpenDraftBox}><Layers className="h-3.5 w-3.5" />改为更新已有草稿</button>}
                    </>
                  )}
                </div>
                {editedRemotely && target?.updateTime && (
                  <p className={`mt-1.5 text-[12px] leading-5 ${updating ? 'text-red-600' : 'text-amber-700'}`} role={updating ? 'alert' : undefined}>
                    公众号后台在 {new Date(target.updateTime * 1000).toLocaleString()} 改过上次那篇（萝卜上次推送是 {new Date(meta.draftPushedAt!).toLocaleString()}）。
                    {updating ? '覆盖会丢掉后台的那些修改。' : '为免丢掉后台的修改，这次默认新建一篇。'}
                  </p>
                )}
                {targetGone && <p className="mt-1.5 text-[11px] text-gray-400">上次推送的那篇已经不在草稿箱里了（删除或已发表），这次新建一篇。</p>}
                {updating && !editedRemotely && <p className="mt-1.5 text-[11px] text-gray-400">那篇已删除或已发表时，会自动新建一篇。</p>}
              </section>

              <section className="space-y-3 border-t border-gray-100 py-4">
                <p className={sectionLabel}>这一篇</p>
                <div className={row}>
                  <label htmlFor="draft-title" className={rowLabel}>标题</label>
                  <div className="relative">
                    <input id="draft-title" value={title} onChange={(event) => setTitle(event.target.value)} className={`${input} pr-14`} placeholder="必填" />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2"><Counter value={title} max={WECHAT_LIMITS.title} /></span>
                  </div>
                </div>
                <div className={row}>
                  <label htmlFor="draft-digest" className={rowLabel}>摘要</label>
                  <div className="relative">
                    <input id="draft-digest" value={digest} onChange={(event) => setDigest(event.target.value)} className={`${input} pr-16`} placeholder="留空则取正文开头" />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2"><Counter value={digest} max={WECHAT_LIMITS.digest} /></span>
                  </div>
                </div>
                <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-3">
                  <span className={`${rowLabel} pt-4`}>封面</span>
                  <div>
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
                      <button
                        type="button"
                        onClick={() => setPickingFromGallery(!pickingFromGallery)}
                        aria-expanded={pickingFromGallery}
                        className={`flex h-14 w-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border text-[11px] ${pickingFromGallery ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-dashed border-gray-300 text-gray-500 hover:border-emerald-400 hover:text-emerald-600'}`}
                      >
                        <LayoutGrid className="h-4 w-4" />从图库选
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-4 text-gray-400">默认用正文第一张图。公众号会裁成 2.35:1 和 1:1 两种比例。</p>
                    {coverNote && <p className="mt-1 text-[11px] leading-4 text-amber-600">{coverNote}</p>}
                    {coverOk && <p className="mt-1 text-[11px] leading-4 text-emerald-600">{coverOk}</p>}
                    {pickingFromGallery && (
                      <GalleryPicker
                        current={cover}
                        onCancel={() => setPickingFromGallery(false)}
                        onPick={(item) => { setCover(item.url); setCoverNote(''); setCoverOk(''); setPickingFromGallery(false); }}
                      />
                    )}
                  </div>
                </div>
              </section>

              {/* 推给哪个号：凭据在「设置 → 公众号」里填一次就不用管；这里只看推给谁，没填就去填 */}
              <section className="border-t border-gray-100 py-4">
                <p className={sectionLabel}>推给哪个号</p>
                <div className="flex items-center gap-2.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-emerald-500' : 'bg-gray-300'}`} aria-hidden="true" />
                  {connected
                    ? <><code className="rounded bg-gray-50 px-1.5 py-0.5 font-mono text-xs text-gray-700">{appId}</code><span className="min-w-0 flex-1 text-xs text-gray-400">凭据已配置</span></>
                    : <span className="min-w-0 flex-1 text-[13px] text-gray-500">{checking ? '正在读取凭据…' : '还没填公众号凭据，推不上去'}</span>}
                  {onOpenSettings && <button type="button" className={ghost} disabled={pushing} onClick={onOpenSettings}><Settings className="h-3.5 w-3.5" />{connected ? '改凭据' : '去填'}</button>}
                </div>
              </section>

              <section className="space-y-3 border-t border-gray-100 py-4">
                <p className={sectionLabel}>发布设置</p>
                <div className={row}>
                  <label htmlFor="draft-author" className={rowLabel}>作者</label>
                  <div className="relative">
                    <input id="draft-author" value={author} onChange={(event) => setAuthor(event.target.value)} placeholder="可空" className={`${input} pr-12`} />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2"><Counter value={author} max={WECHAT_LIMITS.author} /></span>
                  </div>
                </div>
                <div className={row}>
                  <label htmlFor="draft-source" className={rowLabel}>原文链接</label>
                  <input id="draft-source" value={sourceUrl} onChange={(event) => setSourceUrl(event.target.value)} placeholder="可空，显示为「阅读原文」" className={input} />
                </div>
                <label className="flex items-center gap-2 text-[13px] text-gray-700">
                  <input type="checkbox" checked={openComment} onChange={(event) => setOpenComment(event.target.checked)} className="h-4 w-4 accent-emerald-600" />
                  打开留言
                </label>
              </section>

              {(blocking.length > 0 || fieldErrors.length > 0 || error) && (
                <section className="space-y-2 border-t border-gray-100 py-4">
                  {(blocking.length > 0 || fieldErrors.length > 0) && (
                    <ul className="space-y-1 rounded-lg bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-600">
                      {[...blocking.map((issue) => issue.title + (issue.detail ? `：${issue.detail}` : '')), ...fieldErrors].map((text) => <li key={text} className="flex gap-1.5"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{text}</li>)}
                    </ul>
                  )}
                  {error && (
                    <div className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2.5 text-xs leading-5 text-red-600">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0 flex-1">{error}</span>
                      {ipBlocked && onOpenSettings && <button type="button" onClick={onOpenSettings} className="shrink-0 font-medium text-red-700 underline underline-offset-2">去设置加白名单</button>}
                    </div>
                  )}
                </section>
              )}
            </div>

            <footer className="flex items-center justify-between gap-3 border-t border-gray-100 bg-gray-50/60 px-5 py-3">
              <p className="min-w-0 text-xs text-gray-500">
                {pushing && progress
                  ? <span className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />{STEP_LABEL[progress.step]}{progress.step === 'images' && progress.total > 0 ? `（${progress.done}/${progress.total}）` : '…'}</span>
                  : `正文 ${report.stats.chars.toLocaleString()} 字、${report.stats.images} 张图，图片会自动上传到公众号。`}
              </p>
              <div className="flex shrink-0 gap-2">
                <button type="button" disabled={pushing} onClick={onClose} className="rounded-lg px-4 h-[34px] py-0 text-[13px] text-gray-600 hover:bg-gray-100 disabled:opacity-40">取消</button>
                <button type="button" disabled={!canPush} onClick={() => void push()} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 h-[34px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
                  {pushing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{pushing ? '推送中…' : updating ? '更新这篇草稿' : '推到草稿箱'}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
