import { useEffect, useRef, useState } from 'react'

export interface AnimatedNumberProps {
  value: number
  duration?: number
  decimals?: number
  className?: string
}

function prefersReducedMotion(): boolean {
  if (typeof document === 'undefined') return false
  if (document.documentElement.dataset.motion === 'off') return true
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * 数字滚动：只在目标值变化时用 rAF 平滑过渡，遵循“减少动态效果”和系统偏好。
 * 首帧直接显示目标值，避免启动时出现 0 → N 的假数据闪烁。
 */
export function AnimatedNumber({ value, duration = 420, decimals, className }: AnimatedNumberProps): JSX.Element {
  const [display, setDisplay] = useState(value)
  const currentRef = useRef(value)
  const frameRef = useRef<number | null>(null)

  useEffect(() => {
    const from = currentRef.current
    if (from === value) {
      setDisplay(value)
      return
    }
    if (prefersReducedMotion()) {
      currentRef.current = value
      setDisplay(value)
      return
    }
    const start = performance.now()
    const step = (now: number): void => {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = from + (value - from) * eased
      currentRef.current = next
      setDisplay(next)
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step)
      } else {
        currentRef.current = value
        setDisplay(value)
      }
    }
    frameRef.current = requestAnimationFrame(step)
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    }
  }, [value, duration])

  const precision = decimals ?? (Number.isInteger(value) ? 0 : 1)
  const formatted = display.toLocaleString('zh-CN', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision
  })

  return (
    <span className={className} data-animated-number={value}>
      {formatted}
    </span>
  )
}