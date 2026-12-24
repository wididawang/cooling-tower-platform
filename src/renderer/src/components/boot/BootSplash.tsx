// 启动动画：直接播放 GitHub 开源项目 Hksl66/codex-startup-aemeath-line 的 4K 60fps 原版影片
// （爱弥斯 · 星海回眸线稿启动，7.5 秒），不在前端自行绘制或改动画画面。
// 点击任意处、Esc、播放结束都走同一个 finish 出口；加载失败、解码异常、硬超时和减少动效都直接放行到业务界面。
import { Component, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import bootVideo from '../../assets/boot/aemeath_startup.mp4'
import './boot-splash.css'

const EXIT_MS = 280
/** 兜底硬超时：原片 7.5 秒，10 秒仍未结束就直接进入业务界面 */
const HARD_STOP_MS = 10000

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
  const [leaving, setLeaving] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const endedRef = useRef(false)
  const doneCalledRef = useRef(false)
  const exitTimerRef = useRef(0)

  // 点击、Esc、播放结束、异常、超时都走这一个出口：只执行一次，清理旧定时器后再淡出。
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

  // 卸载时清掉淡出定时器，避免卸载后继续回调父组件。
  useEffect(
    () => () => {
      window.clearTimeout(exitTimerRef.current)
    },
    []
  )

  // 减少动效：不播放视频，直接进入业务界面。
  useEffect(() => {
    if (!reduced) return
    if (endedRef.current) return
    endedRef.current = true
    if (doneCalledRef.current) return
    doneCalledRef.current = true
    doneRef.current()
  }, [reduced])

  // 播放原片：监听 ended / error，任何加载或解码失败都直接放行；StrictMode 下卸载时取消标记并暂停，二次挂载会重新播放。
  useEffect(() => {
    if (reduced) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    const onEnded = (): void => finish()
    const onError = (): void => {
      if (!cancelled) finish()
    }
    const tryPlay = (): void => {
      if (cancelled || endedRef.current) return
      const played = video.play()
      if (played && typeof played.catch === 'function') {
        void played.catch((err: DOMException) => {
          if (cancelled) return
          // 编解码不支持：直接放行；窗口在后台时 Chromium 可能暂停纯视频轨，切回窗口获得焦点时会再次尝试播放
          if (err?.name === 'NotSupportedError') finish()
        })
      }
    }
    const onForeground = (): void => {
      if (video.paused) tryPlay()
    }
    video.addEventListener('ended', onEnded)
    video.addEventListener('error', onError)
    window.addEventListener('focus', onForeground)
    document.addEventListener('visibilitychange', onForeground)
    tryPlay()
    return () => {
      cancelled = true
      video.removeEventListener('ended', onEnded)
      video.removeEventListener('error', onError)
      window.removeEventListener('focus', onForeground)
      document.removeEventListener('visibilitychange', onForeground)
      video.pause()
    }
  }, [reduced, finish])

  // 兜底硬超时：绝不卡在启动页。
  useEffect(() => {
    if (reduced) return
    const timer = window.setTimeout(finish, HARD_STOP_MS)
    return () => window.clearTimeout(timer)
  }, [reduced, finish])

  // Esc 随时可跳过。
  useEffect(() => {
    if (reduced) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [reduced, finish])

  if (reduced) return null

  return (
    <div
      className={`boot-video${leaving ? ' is-leaving' : ''}`}
      onClick={finish}
      role="presentation"
      aria-hidden="true"
    >
      <video
        ref={videoRef}
        className="boot-video-el"
        src={bootVideo}
        muted
        autoPlay
        playsInline
        preload="auto"
        disablePictureInPicture
        tabIndex={-1}
      />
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