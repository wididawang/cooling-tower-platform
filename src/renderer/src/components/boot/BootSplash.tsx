// 启动动画（参照 Codex 启动动画设计）：深紫黑星幕 → 完整轮廓线稿 → 左侧品牌面板与进度线 → 彩色画面显现 → 淡出进入业务界面。
// 线稿由背景图自动提取并统一用紫白细线描绘，保证人物轮廓连续可辨；文字与图片配置沿用 bootConfig（localStorage + IndexedDB）。
// 点击任意处、Esc、自动结束都走同一个 finish 出口并清理定时器 / 动画帧 / 事件监听；减少动效与任何异常都直接放行到业务界面。
import { Component, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import logo from '../../assets/logo.png'
import { DEFAULT_BOOT_TEXT, defaultBootImage, loadBootConfig, type BootConfig } from './bootConfig'
import { type ContourPath, extractContours, smooth01 } from './bootOutline'
import './boot-splash.css'

const DURATION = 9700
const EXIT_MS = 360
/** 兜底硬超时：配置读取 + 线稿提取 + 动画 + 退场，超过这个时间无论如何都进入业务界面 */
const HARD_STOP_MS = DURATION + 3000
/** 线稿提取最长等待：图片挂起或解码慢时不阻塞动画开始 */
const CONTOUR_TIMEOUT_MS = 1800
const STAR_COUNT = 26
const PARTICLE_COUNT = 16

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

function drawLineArt(ctx: CanvasRenderingContext2D, paths: ContourPath[]): void {
  ctx.clearRect(0, 0, 1536, 1024)
  if (!paths.length) return
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const trace = (): void => {
    ctx.beginPath()
    for (const path of paths) {
      path.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    }
    ctx.stroke()
  }
  // 外层紫色柔光
  ctx.save()
  ctx.strokeStyle = 'rgba(198, 142, 255, 0.46)'
  ctx.lineWidth = 3.2
  ctx.shadowColor = 'rgba(183, 112, 255, 0.85)'
  ctx.shadowBlur = 16
  trace()
  ctx.restore()
  // 主线
  ctx.save()
  ctx.strokeStyle = '#e7c9ff'
  ctx.lineWidth = 1.45
  trace()
  ctx.restore()
  // 高亮芯线，保证轮廓在深色背景上醒目
  ctx.save()
  ctx.strokeStyle = 'rgba(255, 243, 255, 0.9)'
  ctx.lineWidth = 0.65
  trace()
  ctx.restore()
}

function stageAt(s: number): string {
  if (s < 0.35) return 'wake'
  if (s < 2.8) return 'line'
  if (s < 3.7) return 'brand'
  if (s < 5.8) return 'color'
  return 'hold'
}

function prefersReducedMotion(): boolean {
  try {
    return (
      document.documentElement.dataset.motion === 'off' ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    )
  } catch {
    return false
  }
}

interface Props {
  onDone: () => void
}

function SplashInner({ onDone }: Props): JSX.Element | null {
  const [reduced] = useState(prefersReducedMotion)
  const [config, setConfig] = useState<BootConfig | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [contours, setContours] = useState<ContourPath[] | null>(null)

  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const endedRef = useRef(false)
  const doneCalledRef = useRef(false)
  const exitTimerRef = useRef(0)

  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const artRef = useRef<HTMLImageElement>(null)
  const veilRef = useRef<HTMLDivElement>(null)
  const lineWrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const vignetteRef = useRef<HTMLDivElement>(null)
  const sweepRef = useRef<HTMLDivElement>(null)
  const glintARef = useRef<HTMLElement>(null)
  const glintBRef = useRef<HTMLElement>(null)
  const particlesRef = useRef<HTMLDivElement>(null)
  const brandRef = useRef<HTMLDivElement>(null)
  const progressFillRef = useRef<HTMLDivElement>(null)
  const progressDotRef = useRef<HTMLSpanElement>(null)

  // 点击、Esc、自动结束、兜底超时都走这一个出口：只执行一次，清掉旧定时器再排退场。
  const finish = useCallback(() => {
    if (endedRef.current) return
    endedRef.current = true
    setLeaving(true)
    window.clearTimeout(exitTimerRef.current)
    exitTimerRef.current = window.setTimeout(() => {
      if (doneCalledRef.current) return
      doneCalledRef.current = true
      doneRef.current()
    }, EXIT_MS)
  }, [])

  // 组件卸载时清掉退场定时器，避免卸载后回调已销毁的父组件。
  useEffect(
    () => () => {
      window.clearTimeout(exitTimerRef.current)
    },
    []
  )

  // 减少动效：不播放动画，直接进入业务界面。
  useEffect(() => {
    if (!reduced) return
    if (endedRef.current) return
    endedRef.current = true
    if (doneCalledRef.current) return
    doneCalledRef.current = true
    doneRef.current()
  }, [reduced])

  // 读取本机配置（文字 + IndexedDB 图片）；任何异常都回退默认配置，最多等 600ms。
  useEffect(() => {
    if (reduced) return
    let alive = true
    void loadBootConfig(600)
      .then((next) => {
        if (alive) setConfig(next)
      })
      .catch(() => {
        if (alive) setConfig({ ...DEFAULT_BOOT_TEXT })
      })
    return () => {
      alive = false
    }
  }, [reduced])

  // 兜底硬超时：绝不卡在启动页。
  useEffect(() => {
    if (reduced) return
    const timer = window.setTimeout(finish, HARD_STOP_MS)
    return () => window.clearTimeout(timer)
  }, [reduced, finish])

  // Esc 随时可跳过（配置读取中、动画中、退场中都生效）。
  useEffect(() => {
    if (reduced) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reduced, finish])

  // 动画期间锁住页面滚动，卸载时恢复。
  useEffect(() => {
    if (reduced) return
    const prevOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = prevOverflow
    }
  }, [reduced])

  const backgroundSrc = config ? config.background || defaultBootImage() : null

  // 载入背景图并自动生成线稿轮廓（384×256 采样，映射到 1536×1024）；超时按空线稿继续。
  useEffect(() => {
    if (!backgroundSrc) return
    let cancelled = false
    let settled = false
    let timer = 0
    const settle = (next: ContourPath[]): void => {
      if (cancelled || settled) return
      settled = true
      window.clearTimeout(timer)
      setContours(next)
    }
    timer = window.setTimeout(() => settle([]), CONTOUR_TIMEOUT_MS)
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      try {
        settle(extractContours(img))
      } catch {
        settle([])
      }
    }
    img.onerror = () => settle([])
    img.src = backgroundSrc
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [backgroundSrc])

  // 线稿画到 canvas 上（完整轮廓，静态绘制一次；播放时用 clip-path 从左往右显现）。
  useEffect(() => {
    if (reduced || contours === null) return
    const ctx = canvasRef.current?.getContext('2d') ?? null
    if (ctx) drawLineArt(ctx, contours)
  }, [contours, reduced])

  // 主动画：线稿显现 → 品牌面板 → 彩色背景 → 停留 → 退场。
  useEffect(() => {
    if (reduced || !config || contours === null) return
    if (endedRef.current) return
    const root = rootRef.current
    const stage = stageRef.current
    const art = artRef.current
    const veil = veilRef.current
    const lineWrap = lineWrapRef.current
    const vignette = vignetteRef.current
    const brand = brandRef.current
    const sweep = sweepRef.current
    const fill = progressFillRef.current
    const dot = progressDotRef.current
    const glintA = glintARef.current
    const glintB = glintBRef.current
    const particles = particlesRef.current
    let raf = 0
    let start: number | null = null

    const render = (s: number): void => {
      if (root) {
        root.dataset.stage = stageAt(s)
        root.dataset.elapsed = s.toFixed(2)
      }
      const reveal = smooth01((s - 0.3) / 2.35)
      const brandIn = smooth01((s - 2.05) / 0.75)
      const color = smooth01((s - 3.55) / 1.9)
      const lineOut = smooth01((s - 4.15) / 1.25)
      const drift = smooth01(s / 9.7)

      if (stage) stage.style.transform = `scale(${1.045 - 0.045 * drift})`
      if (lineWrap) {
        lineWrap.style.clipPath = `inset(0 ${(1 - reveal) * 100}% 0 0)`
        lineWrap.style.opacity = String(1 - lineOut)
      }
      if (art) art.style.opacity = String(color)
      if (veil) veil.style.opacity = String(0.62 * (1 - color))
      if (vignette) vignette.style.opacity = String(0.22 + 0.78 * color)
      if (brand) {
        brand.style.opacity = String(brandIn)
        brand.style.transform = `translateY(-50%) translateX(${(1 - brandIn) * -18}px)`
      }
      const p = smooth01((s - 2.35) / 6.6)
      if (fill) fill.style.transform = `scaleX(${p})`
      if (dot) {
        dot.style.left = `${p * 100}%`
        dot.style.opacity = String(brandIn)
      }
      if (sweep) {
        const t = clamp01((s - 4.3) / 1.3)
        sweep.style.opacity = String(Math.sin(t * Math.PI) * 0.16)
        sweep.style.transform = `translateX(${-70 + t * 140}%)`
      }
      if (glintA) {
        glintA.style.opacity = String(smooth01((s - 4.5) / 1.1) * (0.68 + 0.32 * Math.sin(s * 2.2)))
      }
      if (glintB) {
        glintB.style.opacity = String(
          smooth01((s - 4.9) / 1.0) * (0.55 + 0.35 * Math.sin(s * 2.8 + 1.4))
        )
      }
      if (particles) {
        const dots = particles.querySelectorAll('i')
        dots.forEach((node, i) => {
          const el = node as HTMLElement
          el.style.opacity = String(color * (0.2 + 0.45 * (0.5 + 0.5 * Math.sin(s * 1.1 + i * 0.9))))
          el.style.transform = `translate(${Math.sin(s * 0.5 + i) * 9}px, ${-((s * (3 + (i % 4))) % 60)}px)`
        })
      }
    }

    const tick = (ts: number): void => {
      if (endedRef.current) return
      if (start === null) start = ts
      const s = (ts - start) / 1000
      render(s)
      if (s >= DURATION / 1000) {
        finish()
        return
      }
      raf = requestAnimationFrame(tick)
    }

    render(0)
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
    }
  }, [config, contours, reduced, finish])

  if (reduced) return null

  // 配置还没读完（最多 600ms）：先铺一层深色底，可点击 / Esc 跳过。
  if (!config) {
    return (
      <div
        className={`boot2 boot2-wait${leaving ? ' is-leaving' : ''}`}
        onClick={finish}
        role="presentation"
        aria-hidden="true"
      />
    )
  }

  const title = config.title
  const caption = config.caption
  const subtitle = config.subtitle

  return (
    <div
      ref={rootRef}
      className={`boot2${leaving ? ' is-leaving' : ''}${config.background ? ' has-custom-bg' : ''}`}
      onClick={finish}
      role="presentation"
    >
      <div className="boot2-backdrop" aria-hidden="true">
        <div className="boot2-nebula" />
        {Array.from({ length: STAR_COUNT }, (_, i) => (
          <i
            key={i}
            className="boot2-star"
            style={{
              left: `${(i * 37 + 11) % 100}%`,
              top: `${(i * 53 + 7) % 94}%`,
              width: i % 5 === 0 ? 2.6 : 1.6,
              height: i % 5 === 0 ? 2.6 : 1.6,
              animationDelay: `${(i % 7) * 0.55}s`,
              animationDuration: `${2.6 + (i % 5) * 0.8}s`
            }}
          />
        ))}
      </div>

      <div className="boot2-stage" ref={stageRef}>
        <img
          className="boot2-art"
          ref={artRef}
          src={backgroundSrc ?? undefined}
          alt=""
          draggable={false}
        />
        <div className="boot2-veil" ref={veilRef} />
        <div className="boot2-line-wrap" ref={lineWrapRef}>
          <canvas className="boot2-line" ref={canvasRef} width={1536} height={1024} />
        </div>
        <div className="boot2-vignette" ref={vignetteRef} />
        <div className="boot2-sweep" ref={sweepRef} />
        <i className="boot2-glint g1" ref={glintARef} />
        <i className="boot2-glint g2" ref={glintBRef} />
        <div className="boot2-particles" ref={particlesRef}>
          {Array.from({ length: PARTICLE_COUNT }, (_, i) => (
            <i
              key={i}
              style={{
                left: `${(i * 41 + 17) % 96}%`,
                top: `${(i * 29 + 21) % 92}%`,
                width: i % 4 === 0 ? 3 : 2,
                height: i % 4 === 0 ? 3 : 2
              }}
            />
          ))}
        </div>
      </div>

      <div className="boot2-brand" ref={brandRef}>
        <div className="boot2-brand-top">
          <img className="boot2-mark" src={logo} alt="" draggable={false} />
          <span className="boot2-caption">{caption}</span>
        </div>
        <div className={`boot2-title${Array.from(title).length > 8 ? ' is-long' : ''}`}>{title}</div>
        <div className="boot2-subtitle">{subtitle}</div>
        <div className="boot2-progress" aria-hidden="true">
          <div className="boot2-progress-fill" ref={progressFillRef} />
          <span className="boot2-progress-dot" ref={progressDotRef} />
        </div>
      </div>

      <div className="boot2-skip" aria-hidden="true">
        <kbd>Esc</kbd>
        <span>跳过</span>
      </div>
    </div>
  )
}

interface BoundaryProps {
  onFail: () => void
  children: ReactNode
}

interface BoundaryState {
  failed: boolean
}

/** 动画自身出任何渲染错误都直接退出，不影响下面的业务界面 */
class SplashBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  componentDidCatch(): void {
    this.props.onFail()
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function BootSplash({ onDone }: Props): JSX.Element {
  return (
    <SplashBoundary onFail={onDone}>
      <SplashInner onDone={onDone} />
    </SplashBoundary>
  )
}

export default BootSplash