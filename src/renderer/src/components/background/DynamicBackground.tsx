import { memo, useEffect, useRef, useState } from 'react'
import { AppBackdrop } from '@renderer/components/v4/AppBackdrop'
import { useAppearance } from '@renderer/store/appearanceStore'
import type { BgAnimation } from '@renderer/store/appearanceStore'
import { AuroraLayer } from './AuroraLayer'
import { PerspectiveGrid } from './PerspectiveGrid'
import { ParticleNetwork } from './ParticleNetwork'
import { InteractiveGlow } from './InteractiveGlow'
import { createPointerState } from './background.types'
import type { EffectiveBackgroundQuality } from './background.types'

function detectLowPowerDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const cores = navigator.hardwareConcurrency
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return (typeof cores === 'number' && cores > 0 && cores <= 4) || (typeof memory === 'number' && memory <= 4)
}

/** 系统偏好「减少动态效果」或旧设置里的 data-motion=off 都算减少动效 */
export function useReducedMotion(): boolean {
  const read = (): boolean => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false
    const bySystem =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    return bySystem || document.documentElement.dataset.motion === 'off'
  }
  const [reduced, setReduced] = useState(read)

  useEffect(() => {
    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const update = (): void => setReduced(read())
    media?.addEventListener('change', update)
    window.addEventListener('kelde:appearance-changed', update)
    return () => {
      media?.removeEventListener('change', update)
      window.removeEventListener('kelde:appearance-changed', update)
    }
  }, [])

  return reduced
}

function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const onVisibility = (): void => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])
  return visible
}

function resolveQuality(mode: BgAnimation, reducedMotion: boolean): EffectiveBackgroundQuality {
  if (mode === 'off') return 'off'
  if (reducedMotion) return 'eco'
  return mode
}

/**
 * LCTERA V4.0 · DYNAMIC QUANTUM INTERFACE 全局动态科技背景
 *
 * 在 AppLayout 全局外壳里只挂载一次，所有路由共用同一实例，切换页面不重建。
 * 层级：深空渐变 → 动态极光 → 3D 空间网格 → Canvas 粒子网络 → 鼠标交互光球 → 可读性暗角
 * 背景类型切到内置 / 图片 / 纯色 / 主题默认时，自动交回原有的 AppBackdrop（Liquid Glass 背景系统）。
 */
export const DynamicBackground = memo(function DynamicBackground(): JSX.Element {
  const bgKind = useAppearance((state) => state.bgKind)
  const bgAnimation = useAppearance((state) => state.bgAnimation)
  const reducedMotion = useReducedMotion()
  const visible = useDocumentVisible()
  const [lowPower] = useState(detectLowPowerDevice)
  const pointerRef = useRef(createPointerState())

  const quality = resolveQuality(bgAnimation, reducedMotion)
  const interactive = bgKind === 'quantum' && (quality === 'high' || quality === 'balanced')

  // 切到动态科技背景时，第一帧就把 html 标记为深色背景（store 初始化时也会写一次）
  useEffect(() => {
    if (bgKind !== 'quantum') return
    document.documentElement.dataset.bgLum = 'dark'
  }, [bgKind])

  // Pointer Events：鼠标 / 触控笔移动即生效，触屏只在按下时显示，离开窗口或失焦立即隐藏
  useEffect(() => {
    const pointer = pointerRef.current
    if (!interactive) {
      pointer.active = false
      return
    }

    let lastX = pointer.targetX
    let lastY = pointer.targetY
    let lastAt = pointer.lastMoveAt

    const track = (x: number, y: number, pointerType: string): void => {
      const now = performance.now()
      if (!pointer.initialized) {
        pointer.x = x
        pointer.y = y
        pointer.targetX = x
        pointer.targetY = y
        pointer.initialized = true
        pointer.lastMoveAt = now
        pointer.velocity = 0
        pointer.active = true
        pointer.pointerType = pointerType
        lastX = x
        lastY = y
        lastAt = now
        return
      }
      const moved = Math.hypot(x - lastX, y - lastY)
      const elapsed = Math.max(1, now - lastAt)
      pointer.velocity = Math.min(1, (moved / elapsed) * 0.08)
      pointer.targetX = x
      pointer.targetY = y
      pointer.lastMoveAt = now
      pointer.active = true
      pointer.pointerType = pointerType
      lastX = x
      lastY = y
      lastAt = now
    }

    const onPointerMove = (event: PointerEvent): void => {
      // 触屏没有悬停，只有按住拖动时才算激活
      if (event.pointerType === 'touch' && event.buttons === 0) return
      track(event.clientX, event.clientY, event.pointerType)
    }
    const onPointerDown = (event: PointerEvent): void => {
      track(event.clientX, event.clientY, event.pointerType)
    }
    const deactivate = (): void => {
      pointer.active = false
      pointer.velocity = 0
    }
    const onPointerUp = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') deactivate()
    }
    const onPointerOut = (event: PointerEvent): void => {
      if (!event.relatedTarget) deactivate()
    }
    const onVisibility = (): void => {
      if (document.hidden) deactivate()
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerUp, { passive: true })
    window.addEventListener('pointerout', onPointerOut, { passive: true })
    window.addEventListener('blur', deactivate)
    document.documentElement.addEventListener('pointerleave', deactivate)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('pointerout', onPointerOut)
      window.removeEventListener('blur', deactivate)
      document.documentElement.removeEventListener('pointerleave', deactivate)
      document.removeEventListener('visibilitychange', onVisibility)
      pointer.active = false
    }
  }, [interactive])

  if (bgKind !== 'quantum') {
    return <AppBackdrop />
  }

  const showParticleLayers = quality === 'high' || quality === 'balanced'

  return (
    <div
      className={`dq-backdrop dq-quality-${quality}${visible ? '' : ' dq-paused'}`}
      data-quality={quality}
      aria-hidden="true"
    >
      <div className="dq-base" />
      {quality !== 'off' ? (
        <>
          <AuroraLayer />
          <PerspectiveGrid />
          {showParticleLayers ? (
            <>
              <ParticleNetwork quality={quality === 'high' ? 'high' : 'balanced'} lowPower={lowPower} pointerRef={pointerRef} />
              <InteractiveGlow pointerRef={pointerRef} paused={!visible} />
            </>
          ) : null}
        </>
      ) : null}
      <div className="dq-vignette" />
    </div>
  )
})