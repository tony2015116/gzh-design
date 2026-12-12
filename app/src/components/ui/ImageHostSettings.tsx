import { useState } from 'react';
import { CheckCircle2, Loader2, PlugZap, XCircle } from 'lucide-react';
import { checkPicgoConfig, type PicgoConfig } from '../../services/imageUpload';

const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-[13px] outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-[13px] font-medium text-gray-700">{label}</span>
        {children}
      </label>
      {hint && <p className="mt-1 text-[11px] leading-5 text-gray-400">{hint}</p>}
    </div>
  );
}

function CheckButton({ run }: { run: () => Promise<string> }) {
  const [state, setState] = useState<{ status: 'idle' | 'running' | 'ok' | 'error'; message?: string }>({ status: 'idle' });
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={async () => {
          setState({ status: 'running' });
          try {
            setState({ status: 'ok', message: await run() });
          } catch (error) {
            setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
          }
        }}
        disabled={state.status === 'running'}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 h-[30px] py-0 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
      >
        {state.status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
        测试连接（不会上传图片）
      </button>
      {state.message && (
        <p className={`flex items-start gap-1.5 text-xs leading-5 ${state.status === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>
          {state.status === 'ok' ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          {state.message}
        </p>
      )}
    </div>
  );
}

export function PicgoSettings({ value, onChange }: { value: PicgoConfig; onChange: (next: PicgoConfig) => void }) {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-sky-100 bg-sky-50 p-3 text-xs leading-5 text-sky-800">
        正文图片统一交给正在运行的 PicGo 上传，使用 PicGo 里配好的图床（比如 GitHub），正文里只留图片链接。粘贴截图、AI 配图和信息图都走这里；PicGo 没打开时图片不会插入，会提示原因。需要 PicGo 2.4 及以上，并在「PicGo 设置 → 设置 Server」中开启 Server；推荐 PicGo 3.x。
      </div>
      <Field label="PicGo 上传地址" hint="一般不用改。PicGo 里改过端口的话，这里同步改。">
        <input className={inputClass} value={value.url} onChange={(event) => onChange({ ...value, url: event.target.value })} placeholder="http://127.0.0.1:36677/upload" />
      </Field>
      <Field label="PicGo Server 密钥（可选）" hint="PicGo 的 Server 设置了密钥时填写。">
        <input className={inputClass} type="password" value={value.secret} onChange={(event) => onChange({ ...value, secret: event.target.value })} />
      </Field>
      <Field label="指定图床配置名（可选）" hint="PicGo 3 里保存了多套配置时，填配置名称来指定用哪一套；留空用 PicGo 当前默认图床。">
        <input className={inputClass} value={value.configName} onChange={(event) => onChange({ ...value, configName: event.target.value })} />
      </Field>
      <Field label="图库用的图床配置名（可选）" hint="想把「图库」里的常用图片和动图和文章配图分开放，就在 PicGo 里同一个图床下再新建一套配置（比如换个仓库或存储路径），把配置名填在这里；留空就和文章配图放在一起。">
        <input className={inputClass} value={value.galleryConfigName ?? ''} onChange={(event) => onChange({ ...value, galleryConfigName: event.target.value })} placeholder="比如 gzh-gallery" />
      </Field>
      <CheckButton run={() => checkPicgoConfig(value)} />
    </div>
  );
}
