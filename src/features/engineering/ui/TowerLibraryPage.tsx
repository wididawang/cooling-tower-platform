import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { SecondaryButton } from '@renderer/components/v4'
import { LibraryTabs } from '@renderer/components/LibraryTabs'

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
  // - open-cad / copy-cad-path：用系统默认程序打开 CAD 图纸 / 把图纸绝对路径写入剪贴板
  // - towers-sync-info：返回 data/towers.json 当前哈希、updatedAt 与校验后的数据（只读）
  // - save-towers：把页面数据写回 Skill 固定的两个文件（主进程负责校验、哈希冲突检测、备份、替换与回滚）
  // 只接受来自本 iframe（lctera-skill://tower-library）的消息；主进程还会再校验固定路径与数据。
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== SKILL_ORIGIN) return
      const frame = iframeRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data as {
        type?: string
        requestId?: string
        file?: unknown
        data?: unknown
        baseHash?: unknown
      } | null
      if (!data || typeof data.requestId !== 'string') return
      const requestId = data.requestId
      const reply = (type: string, payload: Record<string, unknown>): void => {
        frame.contentWindow?.postMessage({ source: 'lctera-skill-host', type, requestId, ...payload }, SKILL_ORIGIN)
      }

      if (data.type === 'open-cad' || data.type === 'copy-cad-path') {
        if (typeof data.file !== 'string') return
        const isCopy = data.type === 'copy-cad-path'
        const resultType = isCopy ? 'copy-cad-result' : 'open-cad-result'
        const failText = isCopy ? '复制路径失败' : '打开图纸失败'
        if (isCopy) {
          void window.api.app
            .copySkillCadPath(data.file)
            .then((result) => {
              if (result.ok) reply(resultType, { ok: true, path: result.data })
              else reply(resultType, { ok: false, error: result.error })
            })
            .catch((err: unknown) => reply(resultType, { ok: false, error: err instanceof Error ? err.message : failText }))
        } else {
          void window.api.app
            .openSkillCadFile(data.file)
            .then((result) => {
              if (result.ok) reply(resultType, { ok: true })
              else reply(resultType, { ok: false, error: result.error })
            })
            .catch((err: unknown) => reply(resultType, { ok: false, error: err instanceof Error ? err.message : failText }))
        }
        return
      }

      if (data.type === 'towers-sync-info') {
        void window.api.app
          .towerLibraryStatus()
          .then((result) => {
            if (
              result.ok &&
              result.data.available &&
              typeof result.data.towersHash === 'string' &&
              result.data.towersHash.length > 0
            ) {
              reply('towers-sync-info-result', {
                ok: true,
                hash: result.data.towersHash,
                updatedAt: result.data.towersUpdatedAt ?? '',
                data: result.data.towersData ?? null
              })
            } else {
              reply('towers-sync-info-result', {
                ok: false,
                error: result.ok ? result.data.message || '读取 Skill 同步状态失败' : result.error
              })
            }
          })
          .catch((err: unknown) =>
            reply('towers-sync-info-result', {
              ok: false,
              error: err instanceof Error ? err.message : '读取 Skill 同步状态失败'
            })
          )
        return
      }

      if (data.type === 'save-towers') {
        if (typeof data.baseHash !== 'string' || data.baseHash.length === 0 || data.baseHash.length > 128) {
          reply('save-towers-result', { ok: false, code: 'error', error: '缺少有效的文件基线哈希' })
          return
        }
        if (typeof data.data !== 'object' || data.data === null) {
          reply('save-towers-result', { ok: false, code: 'error', error: '缺少待写入的数据' })
          return
        }
        void window.api.app
          .saveTowerLibraryData({ data: data.data, baseHash: data.baseHash })
          .then((result) => {
            if (!result.ok) {
              reply('save-towers-result', { ok: false, code: 'error', error: result.error })
              return
            }
            const payload = result.data
            if (payload.code === 'saved') {
              reply('save-towers-result', {
                ok: true,
                code: 'saved',
                hash: payload.hash,
                updatedAt: payload.updatedAt,
                backupFile: payload.backupFile
              })
              return
            }
            reply('save-towers-result', {
              ok: false,
              code: 'conflict',
              error: payload.message,
              currentHash: payload.currentHash,
              currentUpdatedAt: payload.currentUpdatedAt,
              currentData: payload.currentData
            })
          })
          .catch((err: unknown) =>
            reply('save-towers-result', {
              ok: false,
              code: 'error',
              error: err instanceof Error ? err.message : '写回 Skill 失败'
            })
          )
      }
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
        <div className="flex min-w-0 items-center gap-3">
          <LibraryTabs active="models" />
          <div className="min-w-0 truncate text-[12px] text-secondary" title={skillDir}>
            型号资料只读查看 · 写回已冻结{skillDir ? ` · ${skillDir}` : ''}
          </div>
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