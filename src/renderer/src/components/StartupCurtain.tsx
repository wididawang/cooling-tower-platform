import { useEffect, useState } from 'react'
import logo from '../assets/logo.png'

/**
 * 启动品牌过渡：短促的科技蓝网格 + LCTERA 标识，总时长约 0.9 秒（不超过 1.2 秒）。
 * 纯叠加层、pointer-events: none，不阻塞业务加载；减少动态效果时直接不渲染。
 */
export default function StartupCurtain(): JSX.Element | null {
  const [phase, setPhase] = useState<'hidden' | 'enter' | 'leave'>('hidden')

  useEffect(() => {
    const reduced =
      document.documentElement.dataset.motion === 'off' ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    if (reduced) return
    setPhase('enter')
    const leaveTimer = window.setTimeout(() => setPhase('leave'), 680)
    const doneTimer = window.setTimeout(() => setPhase('hidden'), 920)
    return () => {
      window.clearTimeout(leaveTimer)
      window.clearTimeout(doneTimer)
    }
  }, [])

  if (phase === 'hidden') return null

  return (
    <div className={`startup-curtain${phase === 'leave' ? ' is-leaving' : ''}`} aria-hidden="true">
      <div className="startup-curtain-grid" />
      <div className="startup-curtain-mark">
        <div className="startup-curtain-logo">
          <img src={logo} alt="" />
          <span className="startup-curtain-scan" />
        </div>
        <div className="startup-curtain-word">
          <span className="startup-curtain-brand">LCTERA</span>
          <span className="startup-curtain-sub">COOLING TECHNOLOGY PLATFORM</span>
        </div>
        <div className="startup-curtain-bar">
          <span />
        </div>
      </div>
    </div>
  )
}