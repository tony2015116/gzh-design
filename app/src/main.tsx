import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import './styles/ui-skin.css'
import { initializeUiSkin } from './services/uiSkin'

async function bootstrap() {
  // Tauri 桌面端：先装好 window.gzhDesktop 和不受跨域限制的 fetch，再渲染（网页版和 Electron 版不加载这部分代码）
  if ('__TAURI_INTERNALS__' in window) {
    const { installTauriBridge } = await import('./desktop/tauriBridge')
    await installTauriBridge()
  }
  initializeUiSkin()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void bootstrap()
