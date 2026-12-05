import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@renderer/App'
import '@renderer/styles/index.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('渲染层缺少 #root 容器')
}

// 拖文件进窗口时，默认行为会把整个界面导航成那个文件，这里统一拦掉
window.addEventListener('dragover', (event) => event.preventDefault())
window.addEventListener('drop', (event) => event.preventDefault())

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
