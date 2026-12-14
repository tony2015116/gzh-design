/** 「工作台设置」窗口：AI 排版、PicGo 图床、公众号。从 TypesetterView 拆出来，只搬代码、不改行为。 */
import { ApiConnectionTest } from '../../components/ui/ApiConnectionTest';
import { UiSkinControl } from '../../components/workbench/UiSkinControl';
import { PicgoSettings } from '../../components/ui/ImageHostSettings';
import { MagpieConnect } from '../../components/ui/MagpieConnect';
import { ImagesFolderSettings } from '../../features/images/ImagesFolderSettings';
import { WechatCredentialsForm } from '../../features/publish/WechatCredentialsForm';
import type { WorkbenchSettings } from './useWorkbenchSettings';
import { DataBackupPanel } from '../../features/backup/DataBackupPanel';


export function SettingsDialog({ settings }: { settings: WorkbenchSettings }) {
  const {
    apiKey, setApiKey, apiBaseUrl, setApiBaseUrl, apiModel, setApiModel, imageModel, setImageModel,
    setShowSettings, settingsTab, setSettingsTab, picgoConfig, setPicgoConfig, saveSettings,
  } = settings;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-md animate-in fade-in duration-200">
      <div data-ui-surface role="dialog" aria-modal="true" aria-labelledby="workbench-settings-title" className="m-4 max-h-[calc(100dvh-2rem)] w-[480px] max-w-full overflow-y-auto rounded-[20px] bg-white/95 p-8 shadow-2xl ring-1 ring-black/5 animate-in zoom-in-95 duration-200">
        <div className="mb-6 flex items-center justify-between gap-3"><h3 id="workbench-settings-title" className="text-[15px] font-bold text-gray-900">工作台设置</h3><button type="button" aria-label="关闭工作台设置" onClick={() => setShowSettings(false)} className="grid h-7 w-7 place-items-center rounded-lg p-0 text-[15px] text-gray-500 hover:bg-gray-100">×</button></div>

        <UiSkinControl />

        <div className="mb-5 flex space-x-1 rounded-lg bg-gray-100 p-0.5">
          <button
            onClick={() => setSettingsTab('ai')}
            className={`h-[26px] flex-1 rounded-md py-0 text-[13px] font-medium transition-colors ${
              settingsTab === 'ai'
                ? 'bg-white text-gray-800 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            AI 排版
          </button>
          <button
            onClick={() => setSettingsTab('cdn')}
            className={`h-[26px] flex-1 rounded-md py-0 text-[13px] font-medium transition-colors ${
              settingsTab === 'cdn'
                ? 'bg-white text-gray-800 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            PicGo 图床
          </button>
          <button
            onClick={() => setSettingsTab('wechat')}
            className={`h-[26px] flex-1 rounded-md py-0 text-[13px] font-medium transition-colors ${
              settingsTab === 'wechat'
                ? 'bg-white text-gray-800 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            公众号
          </button>
          <button
            onClick={() => setSettingsTab('data')}
            className={`h-[26px] flex-1 rounded-md py-0 text-[13px] font-medium transition-colors ${
              settingsTab === 'data'
                ? 'bg-white text-gray-800 shadow-sm'
                : 'text-gray-500 hover:text-gray-700'
            }`}
          >
            数据
          </button>
        </div>

        {settingsTab === 'data' && <DataBackupPanel />}

        {settingsTab === 'wechat' && (
          <div className="mb-4 space-y-3">
            <p className="text-[13px] leading-6 text-gray-500">连接公众号后，可以从「复制到公众号」旁边的箭头把文章直接推送到草稿箱，图片会自动上传。</p>
            <WechatCredentialsForm />
          </div>
        )}

        {settingsTab === 'ai' && (
          <div className="mb-4 space-y-4">
            <p className="text-[13px] leading-6 text-gray-500">配置保存在本机，请求直接发送到你填写的服务商；调用费用由你的 API 账户承担。</p>
            <MagpieConnect
              apiKey={apiKey}
              baseUrl={apiBaseUrl}
              model={apiModel}
              imageModel={imageModel}
              onUse={({ apiKey: key, baseUrl }) => { setApiKey(key); setApiBaseUrl(baseUrl); }}
              onModel={setApiModel}
              onRestore={(own) => { setApiKey(own.apiKey); setApiBaseUrl(own.baseUrl); setApiModel(own.model); setImageModel(own.imageModel); }}
            />
            <div>
              <label htmlFor="personal-ai-key" className="mb-1 block text-[13px] font-medium text-gray-700">OpenAI 兼容 API Key</label>
              <input
                id="personal-ai-key"
                autoComplete="off"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-..."
                className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="personal-ai-base" className="mb-1 block text-[13px] font-medium text-gray-700">接口地址（Base URL）</label>
              <input
                id="personal-ai-base"
                type="text"
                value={apiBaseUrl}
                onChange={(event) => setApiBaseUrl(event.target.value)}
                placeholder="默认: https://api.openai.com/v1"
                className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="personal-ai-model" className="mb-1 block text-[13px] font-medium text-gray-700">模型名称（Model）</label>
              <input
                id="personal-ai-model"
                type="text"
                value={apiModel}
                onChange={(event) => setApiModel(event.target.value)}
                placeholder="默认: gpt-4o"
                className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">生图模型（可选）</label>
              <input
                type="text"
                value={imageModel}
                onChange={(event) => setImageModel(event.target.value)}
                placeholder="例如 gpt-image-2；留空则不使用 AI 生图"
                className="w-full rounded-lg border border-gray-300 px-3 h-[30px] py-0 text-[13px] outline-none transition-all focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500"
              />
              <p className="mt-1 text-[11px] leading-5 text-gray-400">AI 写作里的「智能配图」任务和 Agent 放的「萝卜代画」占位块会用它画图，封面图也用它（按张计费，使用上面的 Key 和接口地址）。留空时占位块会留在正文里，配好后再让 Agent 画。</p>
            </div>
            <ApiConnectionTest apiKey={apiKey} baseUrl={apiBaseUrl} model={apiModel}/>
          </div>
        )}

        {settingsTab === 'cdn' && (
          <div className="mb-4">
            <PicgoSettings value={picgoConfig} onChange={setPicgoConfig} />
            <ImagesFolderSettings />
          </div>
        )}

        <div className="mt-6 flex justify-end space-x-3">
          <button
            onClick={() => setShowSettings(false)}
            className="rounded-xl px-5 h-[34px] py-0 text-[13px] font-medium text-gray-600 transition-all hover:bg-gray-100/80 hover:text-gray-900"
          >
            取消
          </button>
          <button
            onClick={saveSettings}
            className="rounded-xl bg-emerald-600 px-5 h-[34px] py-0 text-[13px] font-medium text-white shadow-md transition-all hover:bg-emerald-700 hover:shadow-lg"
          >
            保存设置
          </button>
        </div>
      </div>
    </div>
  );
}
