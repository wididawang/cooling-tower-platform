import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@renderer/App'
import { currentPageTarget, reportIssue } from '@renderer/store/issueStore'
import '@renderer/styles/index.css'
import '@renderer/styles/v3-industrial.css'
import { initAppearance } from '@renderer/utils/theme'

initAppearance()

const container = document.getElementById('root')
if (!container) {
  throw new Error('渲染层缺少 #root 容器')
}

// 拖文件进窗口时，默认行为会把整个界面导航成那个文件，这里统一拦掉
window.addEventListener('dragover', (event) => event.preventDefault())
window.addEventListener('drop', (event) => event.preventDefault())

// 某个异步操作忘了 catch 时别静默失败：3 秒内只提示一次，避免刷屏
let lastRejectAt = 0
window.addEventListener('unhandledrejection', (event) => {
  console.error('[未处理的异步异常]', event.reason)
  const now = Date.now()
  if (now - lastRejectAt < 3000) return
  lastRejectAt = now
  const message = event.reason instanceof Error ? event.reason.message : String(event.reason ?? '')
  reportIssue({
    title: '操作没完成',
    message: message ? `这步操作没成功：${message}` : '有一步操作没成功，请重试',
    target: currentPageTarget()
  })
})

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
