import { useEffect, useRef } from 'react'
import type { PointerRef } from './background.types'

interface InteractiveGlowProps {
  pointerRef: PointerRef
  paused: boolean
}

/**
 * 第五层：鼠标交互光球
 * - 用 Pointer Events 跟踪指针（在 DynamicBackground 里统一监听），这里只做平滑跟随与淡出
 * - 光晕位置每帧向指针插值，不会机械地瞬移；鼠标停下约 1.4 秒后缓慢淡出，离开窗口立即隐藏
 * - 只改 DOM 的 transform / opacity，不走 React setState
 */
export function InteractiveGlow({ pointerRef, paused }: InteractiveGlowProps): JSX.Element {
  const glowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = glowRef.current
    if (!el) return
    if (paused) {
      el.style.opacity = '0'
      return
    }

    const pointer = pointerRef.current
    let x = pointer.initialized ? pointer.x : window.innerWidth / 2
    let y = pointer.initialized ? pointer.y : window.innerHeight / 2
    let snapped = pointer.initialized
    let opacity = 0
    let scale = 1
    let raf = 0
    let running = true
    let last = performance.now()

    const tick = (now: number): void => {
      if (!running) return
      const dt = Math.min(48, Math.max(1, now - last))
      last = now
      const frame = dt / 16.667
      const p = pointerRef.current

      if (!snapped && p.initialized) {
        x = p.targetX
        y = p.targetY
        snapped = true
      }

      // 位置缓动跟随：帧率无关的指数插值
      const follow = 1 - Math.pow(0.86, frame)
      x += (p.targetX - x) * follow
      y += (p.targetY - y) * follow
      p.x = x
      p.y = y

      const recent = p.active && now - p.lastMoveAt < 1400
      const targetOpacity = recent ? 0.88 + Math.min(0.12, p.velocity * 0.12) : 0
      const ease = recent ? 1 - Math.pow(0.84, frame) : 1 - Math.pow(0.96, frame)
      opacity += (targetOpacity - opacity) * ease
      if (opacity < 0.004 && targetOpacity === 0) opacity = 0

      const targetScale = 0.94 + Math.min(0.14, p.velocity * 0.22) + (recent ? 0.04 : 0)
      scale += (targetScale - scale) * (1 - Math.pow(0.9, frame))

      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`
      el.style.opacity = opacity.toFixed(3)
      raf = window.requestAnimationFrame(tick)
    }

    raf = window.requestAnimationFrame(tick)
    return () => {
      running = false
      window.cancelAnimationFrame(raf)
    }
  }, [pointerRef, paused])

  return <div ref={glowRef} className="dq-glow" aria-hidden="true" />
}