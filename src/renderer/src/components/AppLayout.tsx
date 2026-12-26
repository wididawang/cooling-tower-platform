import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { DraftingCompass, FolderOpen, LayoutDashboard, ReceiptText, Settings } from 'lucide-react'
import type { GlobalSearchResult } from '@shared/types'
import ErrorBoundary from '@renderer/components/ErrorBoundary'
import { AppHeader, AppSidebar, SearchInput } from '@renderer/components/v4'
import { DynamicBackground } from '@renderer/components/background/DynamicBackground'
import { ThemeSwitcher } from '@renderer/components/v4/ThemeSwitcher'
import type { AppNavItem, BreadcrumbItem, HeaderStatus } from '@renderer/components/v4'
import GlobalShortcuts from '@features/help/ui/GlobalShortcuts'
import { helpKeyForPath } from '@features/help/ui/helpContent'

/**
 * V4.0 极简高端商务风外壳：
 * 左侧导航：智能选型 / 资料库 / 工程资料库 / 客户订单 / 系统设置
 * - 顶栏 64px：面包屑 + 页面标题 + 全局搜索 + 数据库状态 + 管理员 / 帮助 / 设置
 */

const NAV_ITEMS: readonly AppNavItem[] = [
  { to: '/workbench', label: '工作台', icon: LayoutDashboard, hint: '开始新订单、需要你处理、最近的订单与资料完整度' },
  { to: '/selector', label: '智能选型', icon: DraftingCompass, hint: '选择产品类别与型号，自动读取采购清单和 CAD' },
  { to: '/library', label: '资料库', icon: FolderOpen, hint: '文件资料与型号资料，页内切换' },
  { to: '/orders', label: '客户订单', icon: ReceiptText, hint: '客户订单快照、查询、确认、复制与导出' },
  { to: '/settings', label: '系统设置', icon: Settings, hint: '工程目录、数据存储、备份恢复与日志' }
]

const SIDEBAR_KEY = 'kelde:sidebar-collapsed'

interface Trail {
  title: string
  breadcrumb: BreadcrumbItem[]
}

function pageTrail(pathname: string): Trail {
  if (pathname === '/' || pathname === '/workbench') {
    return { title: '工作台', breadcrumb: [{ label: '工作台' }] }
  }
  if (pathname === '/selector') {
    return { title: '智能选型', breadcrumb: [{ label: '工作台', to: '/workbench' }, { label: '智能选型' }] }
  }
  if (pathname === '/library') {
    return { title: '资料库', breadcrumb: [{ label: '工作台' }, { label: '资料库' }] }
  }
  if (pathname === '/engineering') {
    return { title: '资料库 · 型号资料', breadcrumb: [{ label: '工作台', to: '/workbench' }, { label: '资料库', to: '/library' }, { label: '型号资料' }] }
  }
  if (pathname === '/orders') {
    return { title: '客户订单', breadcrumb: [{ label: '工作台' }, { label: '客户订单' }] }
  }
  if (pathname === '/scheme') {
    return {
      title: '采购方案',
      breadcrumb: [{ label: '工作台' }, { label: '智能选型', to: '/selector' }, { label: '采购方案' }]
    }
  }
  if (pathname === '/settings') {
    return { title: '系统设置', breadcrumb: [{ label: '系统' }, { label: '系统设置' }] }
  }
  if (pathname === '/help') {
    return { title: '使用帮助', breadcrumb: [{ label: '系统' }, { label: '使用帮助' }] }
  }
  return { title: 'LCTERA', breadcrumb: [{ label: '工作台' }] }
}

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

/** 顶栏全局搜索：Ctrl+K 聚焦，结果下拉复用现有 search.global 接口 */
function SearchBox(): JSX.Element {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const hitRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<GlobalSearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)

  const flatHits = useMemo(
    () =>
      result?.groups.flatMap((group) =>
        group.items.map((item) => ({ group: group.group, groupLabel: group.label, item }))
      ) ?? [],
    [result]
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false)
        inputRef.current?.blur()
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    const text = keyword.trim()
    if (!text) {
      setResult(null)
      setError(null)
      setLoading(false)
      setActiveIndex(0)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const response = await window.api.search.global(text)
        if (cancelled) return
        setLoading(false)
        if (response.ok) {
          setResult(response.data)
          setError(null)
        } else {
          setResult(null)
          setError(response.error)
        }
      } catch (caught) {
        if (cancelled) return
        setLoading(false)
        setResult(null)
        setError(caught instanceof Error ? caught.message : '搜索失败')
      }
    }, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [keyword])

  const showPanel = open && keyword.trim().length > 0

  useEffect(() => {
    setActiveIndex(0)
  }, [result])

  useEffect(() => {
    if (activeIndex > Math.max(0, flatHits.length - 1)) setActiveIndex(Math.max(0, flatHits.length - 1))
  }, [flatHits.length, activeIndex])

  useEffect(() => {
    if (!showPanel) return
    hitRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [showPanel, activeIndex])

  const go = useCallback(
    (route: string): void => {
      setOpen(false)
      setKeyword('')
      setResult(null)
      setActiveIndex(0)
      navigate(route)
    },
    [navigate]
  )

  const submit = (): void => {
    const text = keyword.trim()
    const hit = flatHits[activeIndex] ?? flatHits[0]
    if (hit) go(hit.item.route)
    else if (text) navigate('/engineering')
  }

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      setActiveIndex((index) => Math.min(index + 1, Math.max(0, flatHits.length - 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      submit()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      inputRef.current?.blur()
    }
  }

  let lastGroup = ''

  return (
    <div ref={boxRef} className="relative min-w-[150px] w-full max-w-[420px]">
      <SearchInput
        ref={inputRef}
        size="sm"
        value={keyword}
        onChange={(value) => {
          setKeyword(value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onInputKeyDown}
        placeholder="全局搜索：塔型、客户订单…"
        shortcut="Ctrl K"
        aria-label="全局搜索"
        role="combobox"
        aria-expanded={showPanel}
        aria-controls="global-search-results"
        aria-autocomplete="list"
      />

      {showPanel ? (
        <div
          id="global-search-results"
          role="listbox"
          aria-label="全局搜索结果"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-dropdown max-h-[420px] overflow-y-auto p-2 lg-dropdown"
        >
          {loading ? (
            <div className="px-3 py-4 text-[12px] text-tertiary">正在检索本地数据…</div>
          ) : error ? (
            <div className="px-3 py-4 text-[12px] text-critical">搜索失败：{error}</div>
          ) : flatHits.length > 0 ? (
            <div className="space-y-0.5">
              {flatHits.map((entry, index) => {
                const showHeader = entry.group !== lastGroup
                lastGroup = entry.group
                const active = index === activeIndex
                return (
                  <Fragment key={`${entry.group}-${entry.item.id}`}>
                    {showHeader ? (
                      <div className="px-2 pb-1 pt-2 text-[10.5px] font-medium uppercase tracking-[0.1em] text-tertiary">
                        {entry.groupLabel}
                      </div>
                    ) : null}
                    <button
                      id={`global-search-hit-${index}`}
                      ref={(node) => {
                        hitRefs.current[index] = node
                      }}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => go(entry.item.route)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        active ? 'bg-brand-soft' : 'hover:bg-surface2'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-primary">{entry.item.title}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-tertiary">{entry.item.subtitle || '—'}</span>
                      </span>
                      <span className={`shrink-0 text-[11.5px] ${active ? 'text-brand' : 'text-tertiary'}`}>
                        {active ? '打开 →' : ''}
                      </span>
                    </button>
                  </Fragment>
                )
              })}
              <div className="mt-1 flex items-center justify-between border-t border-line px-2 pb-1 pt-2 text-[11px] text-tertiary">
                <span>↑↓ 选择 · Enter 打开 · Esc 收起</span>
                <span>共 {flatHits.length} 条匹配</span>
              </div>
            </div>
          ) : (
            <div className="px-3 py-4">
              <div className="text-[12px] text-secondary">没有找到与「{keyword.trim()}」匹配的内容。</div>
              <div className="mt-1 text-[11px] text-tertiary">按 Enter 打开「工程资料库」页面。</div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

type ServiceState = 'loading' | 'ok' | 'error'

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

function formatClock(now: Date): { time: string; date: string } {
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return {
    time: `${hh}:${mm}`,
    date: `${now.getMonth() + 1}月${now.getDate()}日 周${WEEKDAYS[now.getDay()]}`
  }
}

export default function AppLayout(): JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const trail = pageTrail(location.pathname)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const [serviceState, setServiceState] = useState<ServiceState>('loading')
  const [clock, setClock] = useState(() => formatClock(new Date()))

  // 顶栏时钟：每 15 秒校一次分钟，跨天自动更新日期
  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock(new Date())), 15000)
    return () => window.clearInterval(timer)
  }, [])

  // 记忆侧栏折叠状态
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0')
    } catch {
      // localStorage 不可用时仅本次会话生效
    }
  }, [collapsed])

  // 数据库状态：settings.get 需要读 SQLite，能返回就说明本地数据服务正常
  useEffect(() => {
    let cancelled = false
    const probe = (): void => {
      window.api.settings
        .get()
        .then((response) => {
          if (!cancelled) setServiceState(response.ok ? 'ok' : 'error')
        })
        .catch(() => {
          if (!cancelled) setServiceState('error')
        })
    }
    probe()
    const timer = window.setInterval(probe, 60000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  const dbStatus: HeaderStatus =
    serviceState === 'ok'
      ? { tone: 'ok', label: '数据库正常', title: '本地数据服务运行正常' }
      : serviceState === 'error'
        ? { tone: 'err', label: '数据库异常', title: '本地数据服务读取失败，请检查数据目录或查看系统设置' }
        : { tone: 'idle', label: '数据库检查中' }

  return (
    <>
      <DynamicBackground />
      <div className="v4-app">
        <GlobalShortcuts />
        <AppSidebar collapsed={collapsed} onToggleCollapse={() => setCollapsed((value) => !value)} items={NAV_ITEMS} />
        <div className="v4-main">
          <AppHeader
            title={trail.title}
            breadcrumb={trail.breadcrumb}
            themeSlot={<ThemeSwitcher />}
            dbStatus={dbStatus}
            onHelp={() => navigate(`/help?topic=${encodeURIComponent(helpKeyForPath(location.pathname))}`)}
            onSettings={() => navigate('/settings')}
            clock={clock}
          >
            <SearchBox />
          </AppHeader>
          <main className="v4-canvas" data-issue-anchor="page">
            <ErrorBoundary key={location.pathname}>
              <div key={location.pathname} className="animate-page-in h-full min-h-0">
                <Outlet />
              </div>
            </ErrorBoundary>
          </main>
        </div>
      </div>
    </>
  )
}