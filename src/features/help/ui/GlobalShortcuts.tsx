import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import Modal from '@renderer/components/Modal'
import { SHORTCUTS, helpKeyForPath } from './helpContent'

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/** 全局键盘快捷键与快捷键面板：Ctrl+N 新任务、Ctrl+/ 面板、F1 当前页帮助 */
export default function GlobalShortcuts(): JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onOpen = (): void => setOpen(true)
    window.addEventListener('kelde:open-shortcuts', onOpen)
    return () => window.removeEventListener('kelde:open-shortcuts', onOpen)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (mod && key === 'n') {
        if (isEditableTarget(event.target)) return
        event.preventDefault()
        navigate('/tasks?new=1')
        return
      }
      if (mod && event.key === '/') {
        event.preventDefault()
        setOpen((value) => !value)
        return
      }
      if (event.key === 'F1') {
        event.preventDefault()
        navigate(`/help?topic=${encodeURIComponent(helpKeyForPath(location.pathname))}`)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [location.pathname, navigate])

  return (
    <Modal open={open} title="键盘快捷键" width={540} onClose={() => setOpen(false)}>
      <div className="space-y-2">
        {SHORTCUTS.map((item) => (
          <div key={item.label} className="flex items-center justify-between gap-4 rounded-ctl border border-line bg-[#0c1f31] px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-slate-800">{item.label}</div>
              <div className="mt-0.5 text-[11px] leading-5 text-slate-400">{item.desc}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {item.keys.map((key) => (
                <span key={key} className="kbd">
                  {key}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 text-[11px] leading-5 text-slate-400">
        Ctrl+N 在输入框、下拉框和可编辑区域内不会触发，避免打断正在填写的内容；Esc 可关闭当前弹窗。
      </div>
    </Modal>
  )
}