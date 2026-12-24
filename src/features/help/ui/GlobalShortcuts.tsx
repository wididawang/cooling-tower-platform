import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import Modal from '@renderer/components/Modal'
import { SHORTCUTS, helpKeyForPath } from './helpContent'

/** 全局键盘快捷键与快捷键面板：Ctrl+/ 面板、F1 当前页帮助 */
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
          <div key={item.label} className="flex items-center justify-between gap-4 rounded-ctl border border-line bg-surface2/40 px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-primary">{item.label}</div>
              <div className="mt-0.5 text-[11px] leading-5 text-tertiary">{item.desc}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {item.keys.map((key) => (
                <span key={key} className="v4-kbd">
                  {key}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 text-[11px] leading-5 text-tertiary">Esc 可关闭当前弹窗。</div>
    </Modal>
  )
}