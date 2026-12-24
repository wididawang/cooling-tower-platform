// 启动动画（HTML / CSS / Canvas）：脉冲加载 → 头像圆环 → 碎片汇聚成角色线稿 → 彩色背景显现 → 收拢进入页面。
// 动画逻辑完整复用《生活手帐》BootSplash 的已验证实现，仅替换品牌文案与本机配置存取方式：
// - 文字配置存 localStorage，背景图 / 头像存 IndexedDB（见 bootConfig.ts）。
// - 配置损坏、图片加载失败、读取超时都会回退默认配置继续播放；整体有硬超时兜底，不会卡在启动页。
// - 点击任意处、按 Esc、10 秒自动结束都会走同一个 finish 出口，清理定时器 / 动画帧 / 事件监听。
// - html[data-motion='off'] 或系统「减少动态效果」时直接跳过动画。
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { DEFAULT_BOOT_TEXT, defaultBootImage, loadBootConfig, type BootConfig } from './bootConfig'
import { type ContourPath, extractContours, smooth01 } from './bootOutline'
import './boot-splash.css'

const DURATION = 10000
const EXIT_MS = 360
/** 兜底硬超时：配置读取（≤600ms）+ 动画 10s + 退场，超过这个时间无论如何都进入业务界面 */
const HARD_STOP_MS = DURATION + 2500
/** 线稿提取最长等待：图片挂起或解码慢时不阻塞动画开始 */
const CONTOUR_TIMEOUT_MS = 1500
const LOG_LINES = [
  '> boot sequence / lctera cooling platform',
  '> loading engineering surface ........ ok',
  '> calibrating outline sensor ....... ok',
  '> preparing workspace .............. ok'
]

interface Fragment {
  x: number
  y: number
  pts: [number, number][]
  sx: number
  sy: number
  angle: number
  seed: number
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

function hash(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

function buildFragments(paths: ContourPath[]): Fragment[] {
  let total = 0
  for (const path of paths) {
    for (let i = 1; i < path.pts.length; i += 1) {
      const a = path.pts[i - 1]
      const b = path.pts[i]
      total += Math.hypot(b[0] - a[0], b[1] - a[1])
    }
  }
  if (!total) return []
  const span = Math.max(26, total / 1100)
  const fragments: Fragment[] = []
  let id = 0
  const push = (pts: [number, number][]): void => {
    if (pts.length < 2) return
    const first = pts[0]
    const last = pts[pts.length - 1]
    const x = (first[0] + last[0]) / 2
    const y = (first[1] + last[1]) / 2
    id += 1
    fragments.push({
      x,
      y,
      pts: pts.map(([px, py]) => [px - x, py - y]),
      sx: 768 + (hash(id * 3 + 1) - 0.5) * 1500,
      sy: 512 + (hash(id * 3 + 2) - 0.5) * 980,
      angle: (hash(id * 3 + 3) - 0.5) * Math.PI * 2,
      seed: hash(id * 7 + 5) * Math.PI * 2
    })
  }

  for (const path of paths) {
    let chunk: [number, number][] = [path.pts[0]]
    let used = 0
    for (let i = 1; i < path.pts.length; i += 1) {
      let a = path.pts[i - 1]
      const b = path.pts[i]
      let len = Math.hypot(b[0] - a[0], b[1] - a[1])
      while (len > 0 && used + len >= span) {
        const ratio = (span - used) / len
        const cut: [number, number] = [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]
        chunk.push(cut)
        push(chunk)
        chunk = [cut]
        a = cut
        used = 0
        len = Math.hypot(b[0] - a[0], b[1] - a[1])
      }
      if (len > 0) {
        chunk.push(b)
        used += len
      }
    }
    push(chunk)
  }
  return fragments
}

const PROGRESS_STOPS: [number, number][] = [
  [0, 0],
  [1.05, 0.05],
  [3.0, 0.36],
  [4.05, 0.52],
  [5.0, 0.78],
  [5.8, 0.9],
  [7.8, 1],
  [10, 1]
]

function progressAt(s: number): number {
  for (let i = 1; i < PROGRESS_STOPS.length; i += 1) {
    const [t1, v1] = PROGRESS_STOPS[i - 1]
    const [t2, v2] = PROGRESS_STOPS[i]
    if (s <= t2) return v1 + (v2 - v1) * smooth01((s - t1) / (t2 - t1))
  }
  return 1
}

function stageAt(s: number): string {
  if (s < 1.15) return 'pulse'
  if (s < 3.4) return 'identity'
  if (s < 4.1) return 'scatter'
  if (s < 6.05) return 'drawing'
  if (s < 8.95) return 'portrait'
  return 'closing'
}

function drawCanvas(
  ctx: CanvasRenderingContext2D,
  paths: ContourPath[],
  fragments: Fragment[],
  s: number,
  scatter: number,
  assembling: number
): void {
  ctx.clearRect(0, 0, 1536, 1024)
  if (!paths.length) return
  ctx.strokeStyle = '#d8efe5'
  ctx.lineWidth = 1.35
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (assembling >= 1) {
    ctx.globalAlpha = 1
    ctx.beginPath()
    for (const path of paths) {
      path.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    }
    ctx.stroke()
    return
  }
  const fadeIn = smooth01((s - 3.4) / 0.3)
  const front = assembling * 1.45 - 0.18
  ctx.globalAlpha = 0.85 * fadeIn
  ctx.beginPath()
  for (const frag of fragments) {
    const arrival = smooth01((front - frag.x / 1536 + 0.14) / 0.3)
    const loose = 1 - arrival
    const fromX = 768 + (frag.sx - 768) * (0.06 + 0.94 * scatter)
    const fromY = 512 + (frag.sy - 512) * (0.06 + 0.94 * scatter)
    const x = fromX * loose + frag.x * arrival + Math.sin(s * 2 + frag.seed) * 5 * loose * scatter
    const y = fromY * loose + frag.y * arrival + Math.cos(s * 1.6 + frag.seed) * 5 * loose * scatter
    const angle = frag.angle * loose * scatter
    const cs = Math.cos(angle)
    const sn = Math.sin(angle)
    const size = 0.35 + 0.65 * arrival
    frag.pts.forEach(([px, py], i) => {
      const dx = x + (px * cs - py * sn) * size
      const dy = y + (px * sn + py * cs) * size
      if (i) ctx.lineTo(dx, dy)
      else ctx.moveTo(dx, dy)
    })
  }
  ctx.stroke()
  ctx.globalAlpha = 1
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
  const sceneRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const artRef = useRef<HTMLImageElement>(null)
  const shadeRef = useRef<HTMLDivElement>(null)
  const hudRef = useRef<HTMLDivElement>(null)
  const introRef = useRef<HTMLDivElement>(null)
  const identityRef = useRef<HTMLDivElement>(null)
  const pulseRef = useRef<HTMLDivElement>(null)
  const avatarFrameRef = useRef<HTMLDivElement>(null)
  const dashedRef = useRef<SVGCircleElement>(null)
  const waveRef = useRef<SVGSVGElement>(null)
  const titleRef = useRef<HTMLDivElement>(null)
  const captionRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const cornersRef = useRef<HTMLDivElement>(null)
  const logsRef = useRef<HTMLDivElement>(null)
  const subtitleRef = useRef<HTMLDivElement>(null)
  const flashRef = useRef<HTMLDivElement>(null)
  const shutterRef = useRef<HTMLDivElement>(null)
  const sweepRef = useRef<HTMLDivElement>(null)
  const particlesRef = useRef<HTMLDivElement>(null)
  const ratioRef = useRef<HTMLSpanElement>(null)
  const phaseRef = useRef<HTMLSpanElement>(null)
  const timecodeRef = useRef<HTMLSpanElement>(null)
  const syncFillRef = useRef<HTMLDivElement>(null)

  // 点击、Esc、10 秒到点、兜底超时都走这一个出口：只执行一次，清掉旧定时器再排退场。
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
  // 默认头像直接用背景图；上传过头像才单独替换。
  const avatarSrc = config ? config.avatar || backgroundSrc : null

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

  const fragments = useMemo(() => (contours ? buildFragments(contours) : []), [contours])

  // 主动画：脉冲 → 头像圆环 → 碎片聚线稿 → 彩色背景 → 收拢。
  useEffect(() => {
    if (reduced || !config || contours === null) return
    if (endedRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d') ?? null
    const paths = contours
    const frags = fragments
    const root = rootRef.current
    let raf = 0
    let start: number | null = null
    let lastUI = -Infinity

    const render = (s: number): void => {
      const p = progressAt(s)
      const color = smooth01((s - 6.05) / 0.25)
      const assembling = clamp01((s - 4.1) / 1.6)
      const scatter = smooth01((s - 3.4) / 0.6)
      const introOut = smooth01((s - 3.22) / 0.33)
      const collapse = smooth01((s - 8.95) / 0.6)
      const pinch = smooth01((s - 9.3) / 0.65)
      const closing = s >= 8.95

      if (root) {
        root.dataset.stage = stageAt(s)
        root.dataset.elapsed = s.toFixed(2)
        root.classList.toggle('is-closing', closing)
      }
      if (sceneRef.current) {
        sceneRef.current.style.opacity = collapse >= 1 ? '0' : '1'
        sceneRef.current.style.transform = `scaleY(${Math.max(0.001, 1 - collapse)})`
        sceneRef.current.style.filter = closing ? `brightness(${1 + collapse * 3})` : 'none'
      }
      if (flashRef.current) {
        flashRef.current.style.opacity = String(
          smooth01((s - 6.05) / 0.03) * (1 - smooth01((s - 6.09) / 0.22)) * 0.75
        )
      }
      if (shutterRef.current) {
        shutterRef.current.style.opacity = String(
          smooth01((s - 9.3) / 0.12) * (1 - smooth01((s - 9.92) / 0.05))
        )
        shutterRef.current.style.transform = `scaleX(${1 - pinch})`
      }
      if (introRef.current) introRef.current.style.opacity = String(1 - introOut)
      if (identityRef.current) {
        const show = smooth01((s - 0.95) / 0.65)
        identityRef.current.style.opacity = String(show)
        identityRef.current.style.transform = `translate(-50%, -43%) scale(${0.94 + 0.06 * show})`
      }
      const beat = Math.pow((1 - Math.cos((Math.max(0, s - 1.05) * Math.PI * 2) / 1.08)) / 2, 2)
      if (avatarFrameRef.current) {
        avatarFrameRef.current.style.transform = `translateY(${-4 * beat}px) scale(${1 + 0.025 * beat})`
      }
      if (pulseRef.current) {
        pulseRef.current.style.opacity = String(1 - smooth01((s - 1.15) / 0.5))
        const rings = pulseRef.current.querySelectorAll('i')
        rings.forEach((ring, i) => {
          const phase = (s * 0.75 + i * 0.5) % 1
          ;(ring as HTMLElement).style.transform = `scale(${0.25 + phase * 0.9})`
          ;(ring as HTMLElement).style.opacity = String((1 - phase) * 0.8)
        })
      }
      if (dashedRef.current) {
        dashedRef.current.style.transformOrigin = '200px 200px'
        dashedRef.current.style.transform = `rotate(${s * 16}deg)`
      }
      if (titleRef.current) {
        titleRef.current.style.clipPath = `inset(0 ${(1 - clamp01((s - 1.7) / 0.6)) * 100}% 0 0)`
      }
      if (captionRef.current) {
        captionRef.current.style.opacity = String(smooth01((s - 2.15) / 0.35) * 0.65)
      }
      if (waveRef.current) {
        waveRef.current.style.transform = `scaleY(${0.6 + Math.sin(s * 6) * 0.4})`
      }
      const bootUi = smooth01((s - 0.75) / 0.6) * (1 - color)
      if (gridRef.current) gridRef.current.style.opacity = String(bootUi)
      if (cornersRef.current) cornersRef.current.style.opacity = String(bootUi)
      if (logsRef.current) {
        logsRef.current.style.opacity = String((1 - color) * 0.6)
        const lines = logsRef.current.querySelectorAll('div')
        lines.forEach((line, i) => {
          ;(line as HTMLElement).style.opacity = String(smooth01((s - 0.2 - i * 0.35) / 0.3))
        })
      }
      if (canvas) {
        canvas.style.opacity = String(Math.min(1, Math.max(0, (s - 3.4) / 0.2)) * (1 - color))
        if (ctx && s >= 3.4 && s < 6.35) {
          drawCanvas(ctx, paths, frags, s, scatter, assembling)
        } else if (ctx) {
          ctx.clearRect(0, 0, 1536, 1024)
        }
      }
      if (artRef.current) {
        artRef.current.style.opacity = String(color)
        artRef.current.style.transform = `scale(${1 + 0.012 * smooth01((s - 6.3) / 2.65)})`
      }
      if (shadeRef.current) shadeRef.current.style.opacity = String(color)
      if (hudRef.current) hudRef.current.style.opacity = String(smooth01((s - 6.15) / 0.45))
      if (syncFillRef.current) syncFillRef.current.style.transform = `scaleX(${p})`
      if (sweepRef.current) {
        const sweepT = clamp01((s - 6.05) / 0.8)
        sweepRef.current.style.opacity = String(Math.sin(sweepT * Math.PI) * 0.1)
        sweepRef.current.style.transform = `translateX(${-60 + sweepT * 120}%)`
      }
      if (particlesRef.current) {
        const dots = particlesRef.current.querySelectorAll('i')
        dots.forEach((dot, i) => {
          ;(dot as HTMLElement).style.opacity = String(
            color * (0.12 + 0.28 * (0.5 + 0.5 * Math.sin(s * 0.9 + i)))
          )
          ;(dot as HTMLElement).style.transform = `translate(${Math.sin(s * 0.4 + i) * 8}px, ${-s * (2 + (i % 3))}px)`
        })
      }
      if (subtitleRef.current) {
        subtitleRef.current.style.opacity = String(
          smooth01((s - 6.6) / 0.4) * (1 - smooth01((s - 8.7) / 0.35))
        )
      }
      if (Math.abs(s - lastUI) > 0.08 || s === 0) {
        lastUI = s
        if (ratioRef.current)
          ratioRef.current.textContent = `${(p * 100).toFixed(2).padStart(5, '0')}%`
        if (phaseRef.current) {
          phaseRef.current.textContent = s < 3.0 ? 'INITIALIZING' : p < 1 ? 'SYNCHRONIZING' : 'SYNC COMPLETE'
        }
        if (timecodeRef.current) {
          const sec = Math.floor(s)
          const cs = Math.floor((s - sec) * 30)
          timecodeRef.current.textContent = `00:${String(sec).padStart(2, '0')}:${String(cs).padStart(2, '0')}`
        }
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
  }, [config, contours, fragments, reduced, finish])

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
      <div className="boot2-scene" ref={sceneRef}>
        <img className="boot2-artwork" ref={artRef} src={backgroundSrc ?? undefined} alt="" draggable={false} />
        <canvas className="boot2-canvas" ref={canvasRef} width={1536} height={1024} />
        <div className="boot2-shade" ref={shadeRef} />
        <div className="boot2-scanlines" />
        <div className="boot2-sweep" ref={sweepRef} />
        <div className="boot2-particles" ref={particlesRef}>
          {Array.from({ length: 14 }, (_, i) => (
            <i
              key={i}
              style={{
                width: i % 4 === 0 ? 3 : 1.5,
                height: i % 4 === 0 ? 3 : 1.5,
                left: `${(i * 37 + 7) % 100}%`,
                top: `${(i * 23 + 17) % 100}%`
              }}
            />
          ))}
        </div>
        <div className="boot2-hud" ref={hudRef}>
          <div className="boot2-corner tl" />
          <div className="boot2-corner tr" />
          <div className="boot2-corner bl" />
          <div className="boot2-corner br" />
          <div className="boot2-sync">
            <div className="boot2-sync-head">
              <span>SYNC RATIO</span>
              <span ref={ratioRef}>00.00%</span>
            </div>
            <div className="boot2-sync-track">
              <div className="boot2-sync-fill" ref={syncFillRef} />
            </div>
            <span className="boot2-sync-phase" ref={phaseRef}>
              INITIALIZING
            </span>
          </div>
          <div className="boot2-subtitle" ref={subtitleRef}>
            {subtitle}
          </div>
          <div className="boot2-coords">
            <span>RESONANCE / LCTERA</span>
            <span ref={timecodeRef}>00:00:00</span>
          </div>
        </div>
        <div className="boot2-grid" ref={gridRef} />
        <div className="boot2-corners" ref={cornersRef}>
          <i className="tl" />
          <i className="tr" />
          <i className="bl" />
          <i className="br" />
        </div>
        <div className="boot2-intro" ref={introRef}>
          <div className="boot2-pulse" ref={pulseRef}>
            <i />
            <i />
            <i />
            <b />
          </div>
          <div className="boot2-identity" ref={identityRef}>
            <div className="boot2-radar">
              <svg className="boot2-dial" viewBox="0 0 400 400">
                <circle cx="200" cy="200" r="177" />
                <circle className="boot2-dashed" ref={dashedRef} cx="200" cy="200" r="151" />
                <g>
                  {Array.from({ length: 60 }, (_, i) => {
                    const angle = (i * Math.PI) / 30
                    const inner = i % 5 === 0 ? 181 : 184
                    const outer = i % 5 === 0 ? 199 : 192
                    return (
                      <line
                        key={i}
                        x1={200 + Math.sin(angle) * inner}
                        y1={200 - Math.cos(angle) * inner}
                        x2={200 + Math.sin(angle) * outer}
                        y2={200 - Math.cos(angle) * outer}
                        style={{ opacity: i % 5 === 0 ? 0.9 : 0.55 }}
                      />
                    )
                  })}
                </g>
                <path className="boot2-crosshair" d="M200 9V61 M200 339V391 M9 200H61 M339 200H391" />
              </svg>
              <div className="boot2-avatar-frame" ref={avatarFrameRef}>
                <img className="boot2-avatar" src={avatarSrc ?? undefined} alt="" draggable={false} />
              </div>
              <i className="boot2-reticle tl" />
              <i className="boot2-reticle tr" />
              <i className="boot2-reticle bl" />
              <i className="boot2-reticle br" />
            </div>
            <svg className="boot2-wave" ref={waveRef} viewBox="0 0 400 22">
              <path d="M0 11 Q15 5 30 11 T60 11 T90 11 T120 11 T150 11 T180 11 T210 11 T240 11 T270 11 T300 11 T330 11 T360 11 T400 11" />
            </svg>
            <div className={`boot2-title${Array.from(title).length > 6 ? ' is-long' : ''}`} ref={titleRef}>
              {title}
            </div>
            <div className="boot2-caption" ref={captionRef}>
              {caption}
            </div>
          </div>
        </div>
        <div className="boot2-logs" ref={logsRef}>
          {LOG_LINES.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
        <div className="boot2-flash" ref={flashRef} />
      </div>
      <div className="boot2-shutter" ref={shutterRef} />
      <button
        type="button"
        className="boot2-skip"
        onClick={(event) => {
          event.stopPropagation()
          finish()
        }}
      >
        跳过 <span>ESC</span>
      </button>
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