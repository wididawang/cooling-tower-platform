import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { SecondaryButton } from '@renderer/components/v4'

/** 与主进程 src/main/skillProtocol.ts 的 TOWER_LIBRARY_ENTRY 保持一致 */
const TOWER_LIBRARY_URL = 'lctera-skill://tower-library/templates/tower-library.html'
/** 技能页 iframe 的来源（与 lctera-skill 协议 host 一致），用于校验 postMessage 来源 */
const SKILL_ORIGIN = 'lctera-skill://tower-library'

type PageState = 'checking' | 'ready' | 'missing'

/**
 * 工程资料库（V4.0 技能页）：
 * 用 iframe 加载 cooling-tower-library Skill 的 templates/tower-library.html，
 * 文件由主进程 lctera-skill:// 只读协议从固定模板目录实时读取（不打包进客户端，更新文件后重新加载即可生效）。
 */
export default function TowerLibraryPage(): JSX.Element {
  const [state, setState] = useState<PageState>('checking')
  const [message, setMessage] = useState('')
  const [skillDir, setSkillDir] = useState('')
  const [frameLoaded, setFrameLoaded] = useState(false)
  const [frameKey, setFrameKey] = useState(0)
  const mountedRef = useRef(true)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  const probe = useCallback(async (): Promise<void> => {
    setState('checking')
    setMessage('')
    setFrameLoaded(false)
    const result = await window.api.app.towerLibraryStatus()
    if (!mountedRef.current) return
    if (!result.ok) {
      setState('missing')
      setMessage(result.error)
      return
    }
    setSkillDir(result.data.skillDir)
    if (!result.data.available) {
      setState('missing')
      setMessage(result.data.message)
      return
    }
    setState('ready')
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void probe()
    return () => {
      mountedRef.current = false
    }
  }, [probe])

  // 技能页 iframe 的宿主桥接：
  // - open-cad：用系统默认程序打开 CAD 图纸
  // - copy-cad-path：把 CAD 图纸绝对路径写入剪贴板
  // 只接受来自本 iframe（lctera-skill://tower-library）的消息；主进程还会再校验文件名与目录白名单。
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== SKILL_ORIGIN) return
      const frame = iframeRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data as { type?: string; requestId?: string; file?: string } | null
      if (!data || typeof data.requestId !== 'string' || typeof data.file !== 'string') return
      const isOpen = data.type === 'open-cad'
      const isCopy = data.type === 'copy-cad-path'
      if (!isOpen && !isCopy) return
      const requestId = data.requestId
      const reply = (payload: { ok: boolean; error?: string; path?: string }): void => {
        frame.contentWindow?.postMessage(
          {
            source: 'lctera-skill-host',
            type: isOpen ? 'open-cad-result' : 'copy-cad-result',
            requestId,
            ok: payload.ok,
            error: payload.error ?? '',
            path: payload.path ?? ''
          },
          SKILL_ORIGIN
        )
      }
      if (isCopy) {
        void window.api.app
          .copySkillCadPath(data.file)
          .then((result) => {
            if (result.ok) reply({ ok: true, path: result.data })
            else reply({ ok: false, error: result.error })
          })
          .catch((err: unknown) => reply({ ok: false, error: err instanceof Error ? err.message : '复制路径失败' }))
        return
      }
      void window.api.app
        .openSkillCadFile(data.file)
        .then((result) => {
          if (result.ok) reply({ ok: true })
          else reply({ ok: false, error: result.error })
        })
        .catch((err: unknown) => reply({ ok: false, error: err instanceof Error ? err.message : '打开图纸失败' }))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const reload = (): void => {
    // 换 key 让 iframe 重新发起请求；协议返回 no-store，磁盘上的 HTML/JS 改动会立即生效
    setFrameKey((value) => value + 1)
    void probe()
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 px-3 pb-3 pt-1">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="min-w-0 truncate text-[12px] text-secondary" title={skillDir}>
          塔型资料库 · cooling-tower-library{skillDir ? ` · ${skillDir}` : ''}
        </div>
        <SecondaryButton
          size="sm"
          icon={<RefreshCw size={13} aria-hidden="true" />}
          loading={state === 'checking'}
          onClick={reload}
        >
          重新加载
        </SecondaryButton>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[20px] border border-line bg-card shadow-card">
        {state === 'ready' ? (
          <iframe
            ref={iframeRef}
            key={frameKey}
            title="塔型资料库"
            src={TOWER_LIBRARY_URL}
            className="block h-full w-full border-0"
            onLoad={() => setFrameLoaded(true)}
          />
        ) : null}

        {state === 'ready' && !frameLoaded ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-app-elevated/60 text-[12.5px] text-secondary">
            正在加载塔型资料库页面…
          </div>
        ) : null}

        {state === 'checking' ? (
          <div className="flex h-full items-center justify-center text-[12.5px] text-secondary">正在检查塔型资料库 Skill 目录…</div>
        ) : null}

        {state === 'missing' ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <AlertTriangle size={30} className="text-warning" aria-hidden="true" />
            <div className="text-[14px] font-medium text-primary">塔型资料库页面暂时无法打开</div>
            <div className="max-w-[600px] break-all text-[12.5px] leading-6 text-secondary">{message}</div>
            <SecondaryButton size="sm" onClick={reload}>
              重新加载
            </SecondaryButton>
          </div>
        ) : null}
      </div>
    </div>
  )
}