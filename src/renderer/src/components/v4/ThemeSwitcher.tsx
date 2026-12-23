import { useEffect, useRef, useState } from 'react'
import { Check, Palette } from 'lucide-react'
import { SKINS, useAppearance } from '@renderer/store/appearanceStore'

/** 顶栏主题切换：悬浮玻璃下拉，6 套皮肤即时切换并写入 localStorage */
export function ThemeSwitcher(): JSX.Element {
  const skin = useAppearance((state) => state.skin)
  const selectSkin = useAppearance((state) => state.selectSkin)
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        className="v4-iconbtn"
        title="切换外观主题"
        aria-label="切换外观主题"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Palette size={16} aria-hidden="true" />
      </button>
      {open ? (
        <div className="lg-menu" role="menu" aria-label="外观主题">
          <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-tertiary">外观主题</div>
          {SKINS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={skin === item.id}
              data-active={skin === item.id}
              className="lg-menu-item"
              onClick={() => {
                selectSkin(item.id)
                setOpen(false)
              }}
            >
              <span className="lg-menu-swatch" aria-hidden="true">
                <i style={{ background: item.swatch[0] }} />
                <i style={{ background: item.swatch[2] }} />
              </span>
              <span>{item.name}</span>
              <span className="lg-menu-en">{item.en}</span>
              {skin === item.id ? <Check size={14} aria-hidden="true" className="shrink-0" /> : null}
            </button>
          ))}
          <div className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-[11px] leading-4 text-tertiary">
            更多背景设置：系统设置 → 外观设置
          </div>
        </div>
      ) : null}
    </div>
  )
}