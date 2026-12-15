import { useState } from 'react';
import { CheckCircle2, Loader2, PlugZap, XCircle } from 'lucide-react';
import { checkPicgoConfig, type PicgoConfig } from '../../services/imageUpload';
import { getLocalImagesBridge } from '../../features/images/localImages';
import { loadImageStoreMode, loadLocalCompress, saveImageStoreMode, saveLocalCompress, type ImageStoreMode, type LocalCompress } from '../../services/imageStoreMode';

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
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-3 h-[30px] py-0 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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

const PICGO_STEPS = [
  <>安装并打开 <b>PicGo</b>（2.4 以上，推荐 3.x），在 PicGo 里配好一个图床，比如 GitHub。</>,
  <>在 PicGo 的「设置 → 设置 Server」里<b>打开 Server</b>，端口保持默认的 36677。</>,
  <>回到这里点<b>「测试连接」</b>，通过就可以用了。</>,
];

const Bullets = ({ items, className = '' }: { items: React.ReactNode[]; className?: string }) => (
  <ul className={`mt-1 list-disc space-y-0.5 pl-[18px] text-xs leading-5 text-gray-600 marker:text-gray-400 ${className}`}>
    {items.map((item, index) => <li key={index}>{item}</li>)}
  </ul>
);

const STORE_OPTIONS: Array<{ id: ImageStoreMode; title: string; note: string; points: string[] }> = [
  {
    id: 'local',
    title: '先存在本机',
    note: '（推荐）',
    points: ['粘贴、拖入、AI 配图 → 存进文章文件夹的 images/', '正文里写本机路径，图片一直在你手里', '复制正文、导出图床版时 → 才传到 PicGo', '推草稿箱 → 不需要 PicGo'],
  },
  {
    id: 'picgo',
    title: '插入时同时传到图床',
    note: '（以前的做法）',
    points: ['插图就上传，正文里直接是图床链接', 'PicGo 没开时先存本机，连上后自动补传', '适合：常把文章发到其他平台'],
  },
];

/** 桌面版：文章配图存本机还是插入时就传图床；本机原图要不要压缩 */
function ImageStoreSection() {
  const [mode, setMode] = useState<ImageStoreMode>(loadImageStoreMode);
  const [compress, setCompress] = useState<LocalCompress>(loadLocalCompress);
  return (
    <section className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-3" aria-label="文章配图怎么存">
      <p className="text-[13px] font-semibold text-gray-800">文章配图怎么存</p>
      <fieldset className="mt-1.5 space-y-2">
        {STORE_OPTIONS.map((option) => (
          <label key={option.id} className="flex cursor-pointer items-start gap-2">
            <input type="radio" name="image-store-mode" checked={mode === option.id} onChange={() => { setMode(option.id); saveImageStoreMode(option.id); }} className="mt-1 accent-emerald-600" />
            <span className="min-w-0">
              <span className="text-[13px] font-semibold text-gray-800">{option.title}</span>
              <span className="text-xs text-gray-500">{option.note}</span>
              <Bullets items={option.points} />
            </span>
          </label>
        ))}
      </fieldset>
      <div className="mt-3 border-t border-emerald-100 pt-2.5">
        <label className="flex items-center gap-2">
          <span className="whitespace-nowrap text-[13px] font-semibold text-gray-800">本机原图</span>
          <select value={compress} onChange={(event) => { const next = event.target.value as LocalCompress; setCompress(next); saveLocalCompress(next); }} className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700">
            <option value="auto">太大的照片自动压缩（推荐）</option>
            <option value="original">原样保存</option>
          </select>
        </label>
        {compress === 'auto'
          ? <Bullets items={['宽超过 2560 像素的照片 → 缩到 2560 宽', '大于 5 MB 的照片 → 用高质量 JPG 重存，不缩尺寸', '截图、PNG、动图 → 不动']} />
          : <Bullets items={['手机原图一张可能 5～10 MB，文章文件夹会越来越大', '推草稿箱、复制时仍会自动压到公众号能收的大小']} />}
      </div>
    </section>
  );
}

export function PicgoSettings({ value, onChange }: { value: PicgoConfig; onChange: (next: PicgoConfig) => void }) {
  const desktop = Boolean(getLocalImagesBridge());
  return (
    <div className="space-y-4">
      {desktop && <ImageStoreSection />}
      <section className="picgo-guide rounded-lg border border-emerald-100 bg-emerald-50/60 p-3">
        {desktop ? (
          <>
            <p className="text-[13px] font-semibold text-gray-800">要用图床时：连上 PicGo</p>
            <p className="mt-1 text-xs leading-5 text-gray-600">用到 PicGo 的地方：</p>
            <Bullets items={['复制正文', '导出 Markdown（图床链接）', '选了「插入时同时传到图床」']} />
            <p className="mt-1 text-xs leading-5 text-gray-600">只推草稿箱的话可以不装。</p>
          </>
        ) : (
          <>
            <p className="text-[13px] font-semibold text-gray-800">图片怎么上传</p>
            <p className="mt-1 text-xs leading-5 text-gray-600">
              粘贴的截图、Agent 放进文章的图片、「萝卜代画」画好的图，都交给本机正在运行的 PicGo 传到你的图床，正文里只留图片链接。PicGo 没打开时图片不会插入，会提示原因。
            </p>
          </>
        )}
        <ol className="mt-2.5 space-y-1.5">
          {PICGO_STEPS.map((step, index) => (
            <li key={index} className="flex gap-2 text-xs leading-5 text-gray-700">
              <span className="picgo-step mt-0.5 flex h-4 w-4 flex-none items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <div className="mt-3">
          <CheckButton run={() => checkPicgoConfig(value)} />
        </div>
      </section>

      <div className="space-y-3">
        <p className="text-[12px] font-semibold text-gray-500">高级选项（一般不用改）</p>
        <Field label="PicGo 上传地址" hint="PicGo 里改过 Server 端口的话，这里同步改。">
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
      </div>
    </div>
  );
}
