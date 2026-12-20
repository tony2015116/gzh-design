import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { getWechatBridge, unwrap, type WechatCredentialsInfo } from '../../services/wechatDraft';
import { IpWhitelistSection } from './IpWhitelistSection';
import { WECHAT_CONSOLE_URL, ipFromError } from './wechatConsole';
import { confirmDialog } from '../../components/ui/confirm';

interface Props {
  /** 保存并测试通过后回调 */
  onReady?: (info: WechatCredentialsInfo) => void;
  compact?: boolean;
}

/** 公众号 AppID / AppSecret：只在桌面版可用，AppSecret 加密存在本机，保存后页面读不回来。 */
export function WechatCredentialsForm({ onReady, compact }: Props) {
  const bridge = getWechatBridge();
  const [info, setInfo] = useState<WechatCredentialsInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [appId, setAppId] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!bridge) return;
    unwrap(bridge.getCredentials()).then((value) => {
      setInfo(value);
      setAppId(value.appId ?? '');
      setEditing(!value.configured);
    }).catch((error) => setMessage({ tone: 'error', text: error instanceof Error ? error.message : String(error) }));
  }, [bridge]);

  if (!bridge) {
    return <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-700">推送到草稿箱只能在 Windows 桌面版里用：公众号接口不允许网页直接调用。网页版请用「复制到公众号」。</p>;
  }

  const saveAndTest = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const saved = await unwrap(bridge.saveCredentials({ appId: appId.trim(), secret: secret.trim() || undefined }));
      setInfo(saved);
      setSecret('');
      await unwrap(bridge.testConnection());
      setEditing(false);
      setMessage({ tone: 'ok', text: '连接成功，可以推送了。' });
      onReady?.(saved);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await unwrap(bridge.testConnection());
      setMessage({ tone: 'ok', text: '连接正常。' });
      if (info) onReady?.(info);
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    if (!(await confirmDialog({ title: '清除保存的 AppID 和 AppSecret？', message: '清除后要重新填写才能推草稿。', confirmLabel: '清除', danger: true }))) return;
    const value = await unwrap(bridge.clearCredentials());
    setInfo(value);
    setAppId('');
    setEditing(true);
    setMessage(null);
  };

  return (
    <div className={compact ? '' : 'space-y-3'}>
      {info?.configured && !editing ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 px-3 py-2.5 text-[13px]">
          <KeyRound className="h-4 w-4 text-emerald-600" />
          <span className="text-gray-700">公众号 <span className="font-mono">{info.appId}</span></span>
          <span className="text-xs text-gray-400">AppSecret {info.secretHint}{info.encrypted ? '（已加密保存）' : '（这台电脑不支持系统加密，以明文保存在本机）'}</span>
          <span className="ml-auto flex gap-1">
            <button type="button" disabled={busy} onClick={() => void test()} className="rounded-md px-2 py-1 text-xs text-emerald-700 hover:bg-emerald-50">测试连接</button>
            <button type="button" onClick={() => setEditing(true)} className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-gray-100">修改</button>
            <button type="button" onClick={() => void clear()} className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-gray-100">清除</button>
          </span>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-gray-200 p-3.5">
          <div className="text-xs leading-5 text-gray-500">
            <p className="mb-1 font-medium text-gray-700">第一次使用需要连接公众号：</p>
            <ol className="list-decimal space-y-0.5 pl-4">
              <li>扫码登录 <a href={WECHAT_CONSOLE_URL} target="_blank" rel="noreferrer" className="text-emerald-700 underline decoration-emerald-300 underline-offset-2">微信开发者平台</a>，进入「我的业务 → 公众号」。</li>
              <li>复制 AppID；AppSecret 点启用或重置后复制。</li>
              <li>在同一页的「IP 白名单」里加上这台电脑的出口 IP（下方一键获取）。</li>
            </ol>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">AppID</span>
            <input value={appId} onChange={(event) => setAppId(event.target.value)} placeholder="wx 开头的 18 位" autoComplete="off" className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 font-mono text-[13px] outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">AppSecret{info?.configured && <span className="font-normal text-gray-400">（留空则沿用已保存的 {info.secretHint}）</span>}</span>
            <input type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="32 位字母和数字" autoComplete="off" className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 font-mono text-[13px] outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/30" />
          </label>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] leading-4 text-gray-400">AppSecret 用 Windows 系统加密保存在本机，只用来调用公众号接口。</p>
            <div className="flex shrink-0 gap-2">
              {info?.configured && <button type="button" onClick={() => { setEditing(false); setMessage(null); }} className="rounded-lg px-3 h-[30px] py-0 text-[13px] text-gray-500 hover:bg-gray-100">取消</button>}
              <button type="button" disabled={busy || !appId.trim() || (!secret.trim() && !info?.configured)} onClick={() => void saveAndTest()} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 h-[30px] py-0 text-[13px] font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}保存并测试
              </button>
            </div>
          </div>
        </div>
      )}
      {message && (
        <p className={`flex items-start gap-1.5 text-xs leading-5 ${message.tone === 'ok' ? 'text-emerald-600' : 'text-red-600'}`}>
          {message.tone === 'ok' && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}{message.text}
        </p>
      )}
      {/* 还没连通，或者刚因为 IP 被拒：把白名单这一步摆在眼前 */}
      {(editing || message?.tone === 'error') && (
        <IpWhitelistSection knownIp={message?.tone === 'error' ? ipFromError(message.text) : null} />
      )}
    </div>
  );
}
