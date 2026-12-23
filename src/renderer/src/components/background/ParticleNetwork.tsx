import { useEffect, useRef } from 'react'
import type { PointerRef } from './background.types'

interface ParticleNetworkProps {
  quality: 'high' | 'balanced'
  lowPower: boolean
  pointerRef: PointerRef
}

interface Particle {
  x: number
  y: number
  /** 基础漂移速度，受鼠标扰动后缓慢回到这个速度 */
  baseVx: number
  baseVy: number
  vx: number
  vy: number
  radius: number
  baseAlpha: number
  phase: number
  /** 闪烁角速度（弧度 / 毫秒） */
  twinkle: number
  color: number
  glow: boolean
  energy: number
}

const TAU = Math.PI * 2
const PARTICLE_RGB = ['186, 218, 255', '72, 148, 255', '0, 217, 255', '128, 91, 255'] as const

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function createGlowSprite(rgb: string): HTMLCanvasElement {
  const size = 48
  const sprite = document.createElement('canvas')
  sprite.width = size
  sprite.height = size
  const ctx = sprite.getContext('2d')
  if (!ctx) return sprite
  const center = size / 2
  const gradient = ctx.createRadialGradient(center, center, 0, center, center, center)
  gradient.addColorStop(0, `rgba(${rgb}, 0.95)`)
  gradient.addColorStop(0.24, `rgba(${rgb}, 0.56)`)
  gradient.addColorStop(0.56, `rgba(${rgb}, 0.15)`)
  gradient.addColorStop(1, `rgba(${rgb}, 0)`)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return sprite
}

function createParticle(
  width: number,
  height: number,
  quality: 'high' | 'balanced',
  lowPower: boolean
): Particle {
  const angle = Math.random() * TAU
  const speed = randomBetween(4.5, lowPower ? 11 : 16)
  const glowChance = quality === 'high' ? 0.2 : 0.12
  const isGlow = Math.random() < (lowPower ? glowChance * 0.7 : glowChance)

  let color = 0
  const roll = Math.random()
  if (roll < 0.5) color = 0
  else if (roll < 0.72) color = 1
  else if (roll < 0.9) color = 2
  else color = 3
  if (isGlow) color = Math.random() < 0.4 ? 1 : Math.random() < 0.8 ? 2 : 3

  const baseVx = Math.cos(angle) * speed
  const baseVy = Math.sin(angle) * speed
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    baseVx,
    baseVy,
    vx: baseVx,
    vy: baseVy,
    radius: isGlow ? randomBetween(1.5, 2.7) : randomBetween(0.7, 1.7),
    baseAlpha: isGlow ? randomBetween(0.72, 0.95) : randomBetween(0.24, 0.58),
    phase: Math.random() * TAU,
    twinkle: randomBetween(0.0006, 0.0016),
    color,
    glow: isGlow,
    energy: 0
  }
}

interface NetworkConfig {
  countFactor: number
  dprCap: number
  linkDist: number
  interactionRadius: number
}

function resolveConfig(quality: 'high' | 'balanced', lowPower: boolean): NetworkConfig {
  const baseCount = quality === 'high' ? 1 : 0.64
  return {
    countFactor: lowPower ? baseCount * 0.64 : baseCount,
    dprCap: lowPower ? 1.25 : quality === 'high' ? 2 : 1.5,
    linkDist: quality === 'high' ? 152 : 128,
    interactionRadius: quality === 'high' ? 170 : 135
  }
}

function desiredCount(width: number, height: number, config: NetworkConfig): number {
  const area = width * height
  const raw = Math.round(area / 22500)
  return Math.max(20, Math.min(86, Math.round(raw * config.countFactor)))
}

/**
 * 第三层：Canvas 2D 粒子网络
 * - 单实例：只在 DynamicBackground 里挂载一个 canvas，页面切换不重建
 * - 性能：按窗口面积计算粒子数、限制 DPR、rAF 驱动、隐藏时暂停、卸载时取消帧与监听
 * - 交互：鼠标附近粒子轻微排斥并产生切向能量扰动，连线随距离渐隐
 */
export function ParticleNetwork({ quality, lowPower, pointerRef }: ParticleNetworkProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    const config = resolveConfig(quality, lowPower)
    const sprites = PARTICLE_RGB.map(createGlowSprite)

    let width = Math.max(1, window.innerWidth)
    let height = Math.max(1, window.innerHeight)
    let particles: Particle[] = []
    let raf = 0
    let running = false
    let disposed = false
    let lastFrame = 0
    let frameAccum = 0
    let frameSamples = 0
    let downgrades = 0
    let resizeRaf = 0

    const applySize = (initial: boolean): void => {
      const nextWidth = Math.max(1, window.innerWidth)
      const nextHeight = Math.max(1, window.innerHeight)
      if (!initial && nextWidth === width && nextHeight === height) return
      const ratioX = width > 0 ? nextWidth / width : 1
      const ratioY = height > 0 ? nextHeight / height : 1
      width = nextWidth
      height = nextHeight

      const rawDpr = window.devicePixelRatio || 1
      // 除了限制 DPR，再按像素总量封顶，避免 4K / 高 DPI 屏幕过度渲染
      const budgetDpr = Math.sqrt(3_600_000 / Math.max(1, width * height))
      const dpr = Math.max(0.75, Math.min(rawDpr, config.dprCap, budgetDpr))
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      if (!initial) {
        for (const particle of particles) {
          particle.x *= ratioX
          particle.y *= ratioY
        }
      }
      const count = desiredCount(width, height, config)
      while (particles.length < count) particles.push(createParticle(width, height, quality, lowPower))
      if (particles.length > count) particles.length = count
    }

    const drawFrame = (now: number, dt: number): void => {
      const frame = dt / 16.667
      const dtSec = dt / 1000
      const total = particles.length
      const pointer = pointerRef.current
      const pointerLive = pointer.active && pointer.initialized && now - pointer.lastMoveAt < 2600
      const pointerX = pointer.targetX
      const pointerY = pointer.targetY
      const radius = config.interactionRadius
      const radiusSq = radius * radius

      ctx.clearRect(0, 0, width, height)

      // 1) 更新粒子位置：基础漂移 + 鼠标能量扰动 + 缓慢回稳
      for (let i = 0; i < total; i += 1) {
        const p = particles[i]
        if (pointerLive) {
          const dx = p.x - pointerX
          const dy = p.y - pointerY
          const distSq = dx * dx + dy * dy
          if (distSq > 0.5 && distSq < radiusSq) {
            const dist = Math.sqrt(distSq)
            const force = 1 - dist / radius
            // 轻微排斥 + 一点切向扰动，让鼠标附近像有一团局部能量
            p.vx += (dx / dist) * force * 30 * dtSec
            p.vy += (dy / dist) * force * 30 * dtSec
            p.vx += (-dy / dist) * force * 9 * dtSec
            p.vy += (dx / dist) * force * 9 * dtSec
            p.energy = Math.min(1, p.energy + force * dtSec * 2.2)
          }
        }
        p.energy *= Math.pow(0.92, frame)
        const relax = Math.min(1, dtSec * 1.25)
        p.vx += (p.baseVx - p.vx) * relax
        p.vy += (p.baseVy - p.vy) * relax
        p.x += p.vx * dtSec
        p.y += p.vy * dtSec

        const margin = 24
        if (p.x < -margin) p.x += width + margin * 2
        else if (p.x > width + margin) p.x -= width + margin * 2
        if (p.y < -margin) p.y += height + margin * 2
        else if (p.y > height + margin) p.y -= height + margin * 2
      }

      // 2) 附近粒子连线：距离越远越透明，超出阈值自动断开
      const linkDist = config.linkDist
      const linkDistSq = linkDist * linkDist
      ctx.lineWidth = 0.65
      for (let i = 0; i < total; i += 1) {
        const a = particles[i]
        for (let j = i + 1; j < total; j += 1) {
          const b = particles[j]
          const dx = a.x - b.x
          if (dx > linkDist || dx < -linkDist) continue
          const dy = a.y - b.y
          if (dy > linkDist || dy < -linkDist) continue
          const distSq = dx * dx + dy * dy
          if (distSq >= linkDistSq) continue
          const weight = 1 - Math.sqrt(distSq) / linkDist
          const shimmer = 0.72 + 0.28 * Math.sin(now * 0.0009 + (i + j) * 0.7)
          const alpha = weight * weight * 0.34 * shimmer
          if (alpha < 0.012) continue
          const brightLink = a.glow || b.glow
          ctx.strokeStyle = brightLink
            ? `rgba(0, 217, 255, ${alpha.toFixed(3)})`
            : `rgba(86, 152, 255, ${alpha.toFixed(3)})`
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }

      // 3) 绘制粒子：轻微闪烁，少量粒子带蓝 / 青 / 紫色光点
      for (let i = 0; i < total; i += 1) {
        const p = particles[i]
        const twinkle = 0.74 + 0.26 * Math.sin(now * p.twinkle + p.phase)
        const alpha = Math.min(1, p.baseAlpha * twinkle + p.energy * 0.35)
        if (p.glow) {
          const size = p.radius * (7.5 + p.energy * 2.5)
          ctx.globalAlpha = Math.min(1, alpha * 0.92)
          ctx.drawImage(sprites[p.color], p.x - size / 2, p.y - size / 2, size, size)
          ctx.globalAlpha = 1
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius * (0.7 + p.energy * 0.2), 0, TAU)
          ctx.fillStyle = `rgba(232, 248, 255, ${Math.min(1, alpha * 0.95).toFixed(3)})`
          ctx.fill()
        } else {
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.radius + p.energy * 0.5, 0, TAU)
          ctx.fillStyle = `rgba(${PARTICLE_RGB[p.color]}, ${alpha.toFixed(3)})`
          ctx.fill()
        }
      }
    }

    const tick = (now: number): void => {
      if (!running || disposed) return
      const dt = lastFrame ? Math.min(48, Math.max(1, now - lastFrame)) : 16.7
      lastFrame = now

      // 帧率自适应：连续 90 帧平均帧耗时偏高时，逐级减少粒子数量
      if (dt < 60) {
        frameAccum += dt
        frameSamples += 1
      }
      if (frameSamples >= 90) {
        const average = frameAccum / frameSamples
        if (average > 30 && particles.length > 18 && downgrades < 2) {
          particles.length = Math.max(16, Math.floor(particles.length * 0.72))
          downgrades += 1
        }
        frameAccum = 0
        frameSamples = 0
      }

      drawFrame(now, dt)
      raf = window.requestAnimationFrame(tick)
    }

    const start = (): void => {
      if (running || disposed || document.hidden) return
      running = true
      lastFrame = 0
      raf = window.requestAnimationFrame(tick)
    }

    const stop = (): void => {
      running = false
      if (raf) {
        window.cancelAnimationFrame(raf)
        raf = 0
      }
    }

    const onVisibility = (): void => {
      if (document.hidden) stop()
      else start()
    }

    const onResize = (): void => {
      if (resizeRaf) return
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0
        applySize(false)
      })
    }

    applySize(true)
    start()
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      disposed = true
      stop()
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      particles = []
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [quality, lowPower, pointerRef])

  return <canvas ref={canvasRef} className="dq-particles" aria-hidden="true" />
}