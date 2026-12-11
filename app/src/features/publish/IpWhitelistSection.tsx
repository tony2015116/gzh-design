import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2 } from 'lucide-react';
import { getWechatBridge, unwrap } from '../../services/wechatDraft';
import { WECHAT_CONSOLE_URL } from './wechatConsole';

/**
 * IP 白名单：一键查出这台电脑的出口 IP、复制，然后去控制台粘贴。
 * 白名单是强制的：IP 不在里面，AppID 和 AppSecret 再对，公众号也一律回 40164。
 * knownIp：测试连接时公众号报错里带回来的 IP，有就直接显示。
 */
export function IpWhitelistSection({ knownIp }: { knownIp?: string | null }) {
  const bridge = getWechatBridge();
  const [ip, setIp] = useState<string | null>(null);
  const [source, setSource] = useState<'lookup' | 'wechat' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (knownIp) { setIp(knownIp); setSource('wechat'); setError(''); }
  }, [knownIp]);

  if (!bridge?.egressIp) return null;

  const lookup = async () => {
    setBusy(true);
    setError('');
    try {
      setIp(await unwrap(bridge.egressIp()));
      setSource('lookup');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
    } catch {
      // 剪贴板不可用时退回老办法
      const input = document.createElement('textarea');
      input.value = ip;
      document.body.append(input);
      input.select();
      document.execCommand('copy');
      input.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <section className="space-y-2 rounded-xl border border-gray-200 p-3.5" aria-labelledby="ip-whitelist-title">
      <h4 id="ip-whitelist-title" className="text-xs font-semibold tracking-wide text-gray-700">IP 白名单</h4>
      <p className="text-xs leading-5 text-gray-500">
        这一步<strong className="text-gray-700">不能跳过</strong>：出口 IP 不在白名单里，公众号一律拒绝（40164），AppID 和 AppSecret 填得再对也连不通。
        取到下面这个 IP，粘进{' '}
        <a href={WECHAT_CONSOLE_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-emerald-700 underline decoration-emerald-300 underline-offset-2 hover:text-emerald-800">
          微信开发者平台<ExternalLink className="h-3 w-3" />
        </a>
        {' '}「我的业务 → 公众号」里的「IP 白名单」并保存。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void lookup()} className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}获取出口 IP
        </button>
        {ip && (
          <>
            <code className="rounded-lg bg-gray-100 px-3 py-1.5 font-mono text-[13px] text-gray-800" aria-label="出口 IP">{ip}</code>
            <button type="button" onClick={() => void copy()} className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] text-gray-700 hover:bg-gray-50">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}{copied ? '已复制' : '复制'}
            </button>
          </>
        )}
      </div>
      {ip && (
        <p className="text-[11px] leading-4 text-gray-400">
          {source === 'wechat' ? '这是公众号刚才看到并拒绝的 IP，加进白名单就行。' : '这是这台电脑访问外网的出口 IP，复制到 IP 白名单即可。'}
          开着代理 / VPN 时它是代理的出口；家用宽带重新拨号后可能会变，变了要重新加。白名单保存后几分钟生效。
        </p>
      )}
      {error && <p role="alert" className="text-xs leading-5 text-red-600">{error}</p>}
    </section>
  );
}
