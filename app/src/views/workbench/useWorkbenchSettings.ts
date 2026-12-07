/** 工作台设置的状态：AI 接口、生图模型、PicGo 配置，以及设置窗口的开关 */
import { useState } from 'react';
import { IMAGE_MODEL_KEY, loadImageModel } from '../../services/aiImage';
import { loadPicgoConfig, savePicgoConfig } from '../../services/imageUpload';

export function useWorkbenchSettings() {
  const [apiKey, setApiKey] = useState(localStorage.getItem('openai_api_key') || '');
  const [apiBaseUrl, setApiBaseUrl] = useState(localStorage.getItem('openai_api_base') || '');
  const [apiModel, setApiModel] = useState(localStorage.getItem('openai_model') || '');
  const [imageModel, setImageModel] = useState(() => loadImageModel());
  const [showSettings, setShowSettings] = useState(() => new URLSearchParams(location.search).get('settings') === '1');
  const [settingsTab, setSettingsTab] = useState<'ai' | 'cdn' | 'wechat' | 'data'>('ai');
  const [picgoConfig, setPicgoConfig] = useState(() => loadPicgoConfig());

  const saveSettings = () => {
    localStorage.setItem('openai_api_key', apiKey.trim());
    localStorage.setItem('openai_api_base', apiBaseUrl);
    localStorage.setItem('openai_model', apiModel);
    localStorage.setItem(IMAGE_MODEL_KEY, imageModel.trim());

    savePicgoConfig(picgoConfig);

    setShowSettings(false);
  };

  return {
    apiKey, setApiKey, apiBaseUrl, setApiBaseUrl, apiModel, setApiModel, imageModel, setImageModel,
    showSettings, setShowSettings, settingsTab, setSettingsTab, picgoConfig, setPicgoConfig, saveSettings,
  };
}

export type WorkbenchSettings = ReturnType<typeof useWorkbenchSettings>;
