import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './styles/tokens.css'
import './index.css'
import './styles/ui-skin.css'
import { initializeUiSkin } from './services/uiSkin'

/**
 * 启动出错时把原因直接显示在窗口里，而不是留一片空白（桌面版没有开发者工具可看）。
 * 页面已经正常渲染出来之后的错误不在这里处理。
 */
function showStartupError(error: unknown) {
  const root = document.getElementById('root')
  if (!root || root.childElementCount > 0) return
  const message = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)
  const box = document.createElement('pre')
  box.style.cssText = 'margin:40px;padding:20px;white-space:pre-wrap;font:13px/1.6 ui-monospace,Consolas,monospace;color:#991b1b;background:#fef2f2;border:1px solid #fecaca;border-radius:12px'
  box.textContent = `启动失败，请把下面的内容截图发给开发者：\n\n${message}`
  root.replaceChildren(box)
}
window.addEventListener('error', (event) => showStartupError(event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => showStartupError(event.reason))

async function bootstrap() {
  // Tauri 桌面端：先装好 window.gzhDesktop 和不受跨域限制的 fetch，再渲染（网页版和 Electron 版不加载这部分代码）。
  // 桥接装不上也照样渲染：编辑、排版、复制这些核心功能不依赖它。
  if ('__TAURI_INTERNALS__' in window) {
    try {
      const { installTauriBridge } = await import('./desktop/tauriBridge')
      await installTauriBridge()
    } catch (error) {
      console.error('桌面桥接加载失败', error)
    }
  }
  initializeUiSkin()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

bootstrap().catch(showStartupError)
