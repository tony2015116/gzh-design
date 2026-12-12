import { useEffect, useState } from 'react';
import { Loader2, Plug, RefreshCw } from 'lucide-react';
import { fetchMagpieModels, isMagpieBase, MAGPIE_API_KEY, MAGPIE_BASE_URL, type MagpieModel } from '../../ai/magpie';

/**
 * 设置 → AI 排版里的「使用 Magpie」：一键把接口地址和 Key 指向本机的 Magpie 网关，
 * 再从网关读出可用模型给作者选，不用手抄「服务商/模型」。
 */
export function MagpieConnect({ baseUrl, model, onUse, onModel }: {
  baseUrl: string;
  model: string;
  onUse: (settings: { apiKey: string; baseUrl: string }) => void;
  onModel: (model: string) => void;
}) {
  const active = isMagpieBase(baseUrl);
  const [models, setModels] = useState<MagpieModel[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async (connect: boolean) => {
    setBusy(true);
    setError('');
    try {
      const list = await fetchMagpieModels();
      setModels(list);
      if (connect) onUse({ apiKey: MAGPIE_API_KEY, baseUrl: MAGPIE_BASE_URL });
      // 当前模型不在 Magpie 里时，默认选第一个（路由组优先）
      if (!list.some((item) => item.id === model)) onModel(list[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // 已经在用 Magpie：打开设置时顺手读一次模型列表
  useEffect(() => {
    if (active && models === null) void load(false);
    // 只在打开时读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return (
    <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${active && models ? 'bg-emerald-500' : 'bg-gray-300'}`} aria-hidden="true" />
        <p className="min-w-0 flex-1 text-[12px] leading-5 text-gray-600">
          {active
            ? <>正在用 <b className="font-semibold text-gray-800">Magpie</b> 本机网关：AI 功能走你在 Magpie 里登录的套餐，额度用完自动换账号。</>
            : <>装了 <b className="font-semibold text-gray-800">Magpie</b>？一键改用它的本机网关，用你已经付费的 Claude、ChatGPT、Kimi 等套餐。</>}
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => void load(!active)}
          className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 text-[12px] font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : active ? <RefreshCw className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />}
          {active ? '刷新模型' : '使用 Magpie'}
        </button>
      </div>
      {active && models && models.length > 0 && (
        <label className="mt-2 flex items-center gap-2 text-[12px] text-gray-600">
          <span className="shrink-0">模型</span>
          <select
            value={models.some((item) => item.id === model) ? model : ''}
            onChange={(event) => onModel(event.target.value)}
            className="h-[30px] min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-2 py-0 text-[13px] outline-none focus:border-emerald-500"
          >
            {!models.some((item) => item.id === model) && <option value="">（{model || '未选'}，不在 Magpie 的列表里）</option>}
            {models.some((item) => item.group) && (
              <optgroup label="路由组（Magpie 自动切换）">
                {models.filter((item) => item.group).map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
              </optgroup>
            )}
            <optgroup label="模型">
              {models.filter((item) => !item.group).map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
            </optgroup>
          </select>
        </label>
      )}
      {error && <p className="mt-1.5 text-[12px] leading-5 text-red-600" role="alert">{error}</p>}
    </div>
  );
}
