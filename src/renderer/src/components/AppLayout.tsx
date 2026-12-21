import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { APP_NAME, APP_VERSION } from '@shared/constants'
import type { GlobalSearchResult, WorkcenterSummary } from '@shared/types'
import {
  Bell,
  Bot,
  Boxes,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleCheckBig,
  CircleHelp,
  Database,
  DraftingCompass,
  Factory,
  FileBarChart,
  Flag,
  FolderKanban,
  HardDrive,
  Inbox,
  Layers3,
  LayoutDashboard,
  Library,
  ListTodo,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  PanelsTopLeft,
  Plus,
  ReceiptText,
  Scissors,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserRound,
  Warehouse,
  Wrench,
  X
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import logo from '../assets/logo.png'
import ErrorBoundary from '@renderer/components/ErrorBoundary'
import { Icon, IconButton } from '@renderer/components/ui'
import GlobalShortcuts from '@features/help/ui/GlobalShortcuts'
import OnboardingWizard from '@features/help/ui/OnboardingWizard'
import { ONBOARDING_STORAGE_KEY, helpKeyForPath } from '@features/help/ui/helpContent'
import { formatDateTime } from '@renderer/utils/format'

interface NavItem {
  to: string
  label: string
  end?: boolean
  section: string
  icon: NavIconName
  /** 简短说明，收起侧栏时作为悬停提示 */
  hint?: string
  /** 规划中、尚未开放的入口：导航保留路线说明页，但明确标记 */
  planned?: boolean
}

type NavIconName =
  | 'dashboard'
  | 'task'
  | 'calendar'
  | 'inbox'
  | 'project'
  | 'bom'
  | 'layers'
  | 'library'
  | 'product'
  | 'tower'
  | 'parts'
  | 'cut'
  | 'check'
  | 'stock'
  | 'design'
  | 'notifications'
  | 'milestone'
  | 'supplier'
  | 'inventorySafety'
  | 'requirement'
  | 'quality'
  | 'aftersales'
  | 'report'
  | 'assistant'
  | 'help'
  | 'settings'

/** 六个固定分组：保留全部 28 个入口与路由，只按业务域重新归类 */
const NAV_GROUPS: ReadonlyArray<{ label: string; hint: string }> = [
  { label: '工作中心', hint: 'WORKCENTER' },
  { label: '技术中心', hint: 'ENGINEERING' },
  { label: '供应链中心', hint: 'SUPPLY CHAIN' },
  { label: '质量服务中心', hint: 'QUALITY & SERVICE' },
  { label: '生产中心', hint: 'PRODUCTION' },
  { label: '系统中心', hint: 'SYSTEM' }
]

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '首页', end: true, section: '工作中心', icon: 'dashboard', hint: '运营指挥中心' },
  { to: '/tasks', label: '任务中心', section: '工作中心', icon: 'task', hint: '待办、逾期、等待中与操作记录' },
  { to: '/calendar', label: '日历时间线', section: '工作中心', icon: 'calendar', hint: '任务截止与采购下单/交货节点' },
  { to: '/inbox', label: '快速收件箱', section: '工作中心', icon: 'inbox', hint: '先记录，再整理为任务' },
  { to: '/notifications', label: '通知中心', section: '工作中心', icon: 'notifications', hint: '逾期、到货、低库存与质量提醒' },

  { to: '/projects', label: '项目台账', section: '技术中心', icon: 'project' },
  { to: '/requirements', label: '客户需求', section: '技术中心', icon: 'requirement', hint: '需求记录、待确认参数与技术评估' },
  { to: '/workspace', label: '冷却塔项目文件', section: '技术中心', icon: 'tower' },
  { to: '/products', label: '产品技术数据库', section: '技术中心', icon: 'product', hint: '冷却塔产品档案与 Excel 导入' },
  { to: '/models', label: '型号主数据', section: '技术中心', icon: 'tower', hint: '标准型号、别名、历史写法治理与引用' },
  { to: '/library', label: '技术资料管理', section: '技术中心', icon: 'library', hint: '技术档案归档与资料索引' },

  { to: '/bom', label: '采购清单', section: '供应链中心', icon: 'bom' },
  { to: '/unit-materials', label: '单台用料', section: '供应链中心', icon: 'layers' },
  { to: '/inventory', label: '库存材料', section: '供应链中心', icon: 'stock' },
  { to: '/suppliers', label: '供应商与采购', section: '供应链中心', icon: 'supplier', hint: '供应商档案、报价对比与采购跟踪' },
  { to: '/inventory-safety', label: '库存安全齐套', section: '供应链中心', icon: 'inventorySafety', hint: '安全库存、项目预留、盘点与齐套率' },

  { to: '/quality', label: '质量管理', section: '质量服务中心', icon: 'quality', hint: '检验计划、不合格整改、复验与关闭' },
  { to: '/aftersales', label: '售后服务', section: '质量服务中心', icon: 'aftersales', hint: '设备档案、服务工单、备件与回访' },
  { to: '/milestones', label: '项目里程碑', section: '质量服务中心', icon: 'milestone', hint: '里程碑、进度、风险与交付清单' },
  { to: '/archive', label: '归档记录', section: '质量服务中心', icon: 'milestone', hint: '已归档业务记录查看与恢复' },
  { to: '/reports', label: '报表中心', section: '质量服务中心', icon: 'report', hint: '真实数据汇总与 Excel 导出' },

  { to: '/design', label: '设计工作台', section: '生产中心', icon: 'design' },
  { to: '/parts', label: '板件清单', section: '生产中心', icon: 'parts', hint: '板件清单版本、Excel 导入与生产时间线' },
  { to: '/cut-batches', label: '切割批次', section: '生产中心', icon: 'cut', hint: '切割批次、数量结果与 NC 文件哈希校验' },
  { to: '/assembly', label: '组装核对', section: '生产中心', icon: 'check', hint: '项目检查表、逐项核对与签核' },

  { to: '/assistant', label: '资料检索', section: '系统中心', icon: 'assistant', hint: '离线检索本机资料、引用出处与草稿采纳' },
  { to: '/help', label: '帮助中心', section: '系统中心', icon: 'help', hint: '页面说明、FAQ、快捷键与更新日志' },
  { to: '/settings', label: '设置', section: '系统中心', icon: 'settings' }
]

const WEEKDAY_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const
const SIDEBAR_KEY = 'kelde:sidebar-collapsed'
const NAV_GROUPS_KEY = 'kelde:nav-collapsed-groups'

/** 页面标题与路径说明，顶栏展示“当前页面路径” */
function pageTrail(pathname: string): { section: string; title: string; path: string } {
  if (pathname === '/') return { section: '工作中心', title: '运营指挥中心', path: '智能制造 · 驱动未来' }
  if (pathname.startsWith('/projects/')) return { section: '技术中心', title: '项目详情', path: '技术中心 / 项目台账 / 项目详情' }
  const item = NAV_ITEMS.find((nav) => nav.to !== '/' && (pathname === nav.to || pathname.startsWith(`${nav.to}/`)))
  if (item) return { section: item.section, title: item.label, path: `${item.section} / ${item.label}` }
  return { section: '工作中心', title: '未知页面', path: '未知页面' }
}

/** 侧栏图标统一走 Lucide：24 视框、1.6 线宽，颜色由 currentColor 继承 */
const NAV_ICONS: Record<NavIconName, LucideIcon> = {
  dashboard: LayoutDashboard,
  task: ListTodo,
  calendar: CalendarDays,
  inbox: Inbox,
  project: FolderKanban,
  bom: ReceiptText,
  layers: Layers3,
  library: Library,
  product: Boxes,
  tower: Factory,
  parts: PanelsTopLeft,
  cut: Scissors,
  check: CircleCheckBig,
  stock: Warehouse,
  design: DraftingCompass,
  notifications: Bell,
  milestone: Flag,
  supplier: Truck,
  inventorySafety: ShieldAlert,
  requirement: MessageSquareText,
  quality: ShieldCheck,
  aftersales: Wrench,
  report: FileBarChart,
  assistant: Bot,
  help: CircleHelp,
  settings: Settings
}

function NavIcon({ name }: { name: NavIconName }): JSX.Element {
  return <Icon icon={NAV_ICONS[name]} size={16} />
}

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

function readCollapsedGroups(): string[] {
  try {
    const raw = window.localStorage.getItem(NAV_GROUPS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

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

  // Ctrl+K / Cmd+K 聚焦全局搜索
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

  // 点击外部或按 Esc 收起下拉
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

  // 输入防抖 220ms，再查本地数据库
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

  // 结果变化后回到第一条；结果变短时避免高亮越界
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
    else if (text) navigate(`/library?tab=index&q=${encodeURIComponent(text)}`)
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
    <div ref={boxRef} className="relative w-full min-w-[240px] max-w-[600px]">
      <div className="flex h-9 items-center gap-2 rounded-ctl border border-line bg-app-elevated px-3 transition-colors focus-within:border-brand/70 focus-within:shadow-[var(--shadow-focus)]">
        <Search size={15} className="shrink-0 text-tertiary" aria-hidden="true" />
        <input
          ref={inputRef}
          value={keyword}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="global-search-results"
          aria-autocomplete="list"
          aria-activedescendant={showPanel && flatHits.length > 0 ? `global-search-hit-${activeIndex}` : undefined}
          onChange={(event) => {
            setKeyword(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onInputKeyDown}
          placeholder="全局搜索：项目编号、客户、产品型号、文档、资料…"
          aria-label="全局搜索"
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-tertiary"
        />
        {keyword ? (
          <IconButton
            icon={X}
            label="清空搜索"
            size="sm"
            iconSize={13}
            className="-mr-1 h-6 w-6 text-tertiary hover:text-primary"
            onClick={() => {
              setKeyword('')
              setResult(null)
              setActiveIndex(0)
              inputRef.current?.focus()
            }}
          />
        ) : (
          <span className="kbd shrink-0">Ctrl K</span>
        )}
      </div>

      {showPanel ? (
        <div
          id="global-search-results"
          role="listbox"
          aria-label="全局搜索结果"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-dropdown max-h-[440px] overflow-y-auto rounded-card border border-line bg-app-elevated p-2 shadow-pop"
        >
          {loading ? (
            <div className="px-3 py-4 text-[12px] text-tertiary">正在检索本地数据…</div>
          ) : error ? (
            <div className="px-3 py-4 text-[12px] text-critical">搜索失败：{error}</div>
          ) : flatHits.length > 0 ? (
            <div className="space-y-1">
              {flatHits.map((entry, index) => {
                const showHeader = entry.group !== lastGroup
                lastGroup = entry.group
                const active = index === activeIndex
                return (
                  <Fragment key={`${entry.group}-${entry.item.id}`}>
                    {showHeader ? (
                      <div className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-tertiary">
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
                      className={`flex w-full items-center justify-between gap-3 rounded-ctl border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-brand/35 bg-brand/10'
                          : 'border-transparent hover:bg-surface2'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] text-primary">{entry.item.title}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-tertiary">{entry.item.subtitle || '—'}</span>
                      </span>
                      <span className={`shrink-0 text-[11px] ${active ? 'text-brand' : 'text-tertiary'}`}>
                        {active ? '打开 →' : ''}
                      </span>
                    </button>
                  </Fragment>
                )
              })}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-2 pb-1 pt-2 text-[11px] text-tertiary">
                <span>
                  <span className="kbd mr-1">↑↓</span>选择
                </span>
                <span>
                  <span className="kbd mr-1">Enter</span>打开
                </span>
                <span>
                  <span className="kbd mr-1">Esc</span>收起
                </span>
                <span className="ml-auto">共 {flatHits.length} 条匹配</span>
              </div>
            </div>
          ) : (
            <div className="px-3 py-4">
              <div className="text-[12px] text-secondary">
                没有找到与「{keyword.trim()}」匹配的项目、产品、文档或资料。
              </div>
              <div className="mt-1 text-[11px] text-tertiary">按 Enter 可到技术资料索引中搜索完整关键词。</div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

function readOnboardingDone(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'done'
  } catch {
    // localStorage 不可用时不要每次启动都弹引导卡住用户
    return true
  }
}

type ServiceState = 'loading' | 'ok' | 'error'

export default function AppLayout(): JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const trail = pageTrail(location.pathname)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>(readCollapsedGroups)
  const [onboardingOpen, setOnboardingOpen] = useState(() => !readOnboardingDone())
  const [backup, setBackup] = useState<{ count: number; latestAt: string | null } | null>(null)
  const [workSummary, setWorkSummary] = useState<WorkcenterSummary | null>(null)
  const [serviceState, setServiceState] = useState<ServiceState>('loading')
  const [unreadCount, setUnreadCount] = useState(0)
  const [clockNow, setClockNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // 记忆侧栏与分组折叠状态
  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0')
    } catch {
      // localStorage 不可用时仅本次会话生效
    }
  }, [collapsed])

  useEffect(() => {
    try {
      window.localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify(collapsedGroups))
    } catch {
      // 同上
    }
  }, [collapsedGroups])

  // 默认展开当前路由所属分组：路由变化时只补齐活动分组，不覆盖用户其他分组选择
  useEffect(() => {
    setCollapsedGroups((current) => (current.includes(trail.section) ? current.filter((label) => label !== trail.section) : current))
  }, [location.pathname, trail.section])

  // 顶栏任务角标 / 侧栏数据服务状态：读取真实待办/逾期计数，任务页发生改动或定时刷新时同步
  useEffect(() => {
    let cancelled = false
    const loadSummary = (): void => {
      window.api.workcenter
        .overview()
        .then((response) => {
          if (cancelled) return
          if (response.ok) {
            setWorkSummary(response.data.summary)
            setServiceState('ok')
          } else {
            setServiceState('error')
          }
        })
        .catch(() => {
          if (!cancelled) setServiceState('error')
        })
    }
    loadSummary()
    const onChanged = (): void => loadSummary()
    window.addEventListener('kelde:workcenter-changed', onChanged)
    const timer = window.setInterval(loadSummary, 60000)
    return () => {
      cancelled = true
      window.removeEventListener('kelde:workcenter-changed', onChanged)
      window.clearInterval(timer)
    }
  }, [location.pathname])

  // 通知未读角标：主进程写入后广播、通知页操作事件、路由切换与定时兜底刷新
  useEffect(() => {
    let cancelled = false
    const loadUnread = (): void => {
      window.api.business.notifications
        .unreadCount()
        .then((response) => {
          if (!cancelled && response.ok) setUnreadCount(Number(response.data) || 0)
        })
        .catch(() => undefined)
    }
    loadUnread()
    const off = window.api.business.notifications.onUpdated((count) => setUnreadCount(Number(count) || 0))
    const onChanged = (): void => loadUnread()
    window.addEventListener('kelde:notifications-changed', onChanged)
    const timer = window.setInterval(loadUnread, 30000)
    return () => {
      cancelled = true
      off()
      window.removeEventListener('kelde:notifications-changed', onChanged)
      window.clearInterval(timer)
    }
  }, [location.pathname])

  // 顶栏备份状态：读取真实备份列表，失败时显示“尚未备份”
  useEffect(() => {
    let cancelled = false
    const loadBackup = (): void => {
      window.api.app
        .backupList()
        .then((response) => {
          if (cancelled) return
          if (response.ok) {
            const list = [...response.data].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            setBackup({ count: list.length, latestAt: list[0]?.createdAt ?? null })
          } else {
            setBackup({ count: 0, latestAt: null })
          }
        })
        .catch(() => {
          if (!cancelled) setBackup({ count: 0, latestAt: null })
        })
    }
    loadBackup()
    const onChanged = (): void => loadBackup()
    window.addEventListener('kelde:backup-changed', onChanged)
    return () => {
      cancelled = true
      window.removeEventListener('kelde:backup-changed', onChanged)
    }
  }, [location.pathname])

  // 首次启动三步向导：放在路由内部，向导里的 useNavigate 才能在 Router 上下文里工作
  useEffect(() => {
    const open = (): void => setOnboardingOpen(true)
    window.addEventListener('kelde:open-onboarding', open)
    return () => window.removeEventListener('kelde:open-onboarding', open)
  }, [])

  const closeOnboarding = (): void => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, 'done')
    } catch {
      // 存不下也不影响关闭本次引导
    }
    setOnboardingOpen(false)
  }

  const toggleGroup = (label: string): void => {
    setCollapsedGroups((current) => (current.includes(label) ? current.filter((item) => item !== label) : [...current, label]))
  }

  const sidebarWidth = collapsed ? 'var(--sidebar-collapsed)' : 'var(--sidebar-width)'
  const serviceDot =
    serviceState === 'ok' ? 'bg-success' : serviceState === 'error' ? 'bg-critical' : 'bg-warning animate-pulse-status'
  const serviceLabel = serviceState === 'ok' ? '正常' : serviceState === 'error' ? '异常' : '检查中'
  const backupLabel = backup == null ? '读取中' : backup.count > 0 ? `已备份 ${backup.count} 份` : '尚未备份'
  const backupDot = backup == null ? 'bg-warning animate-pulse-status' : backup.count > 0 ? 'bg-success' : 'bg-warning'
  const backupTitle =
    backup == null
      ? '备份状态读取中'
      : backup.count > 0
        ? `已备份 ${backup.count} 份 · 最近 ${formatDateTime(backup.latestAt)}`
        : '尚未备份，点击前往设置'
  const backupShort = backup == null ? '读取中' : backup.count > 0 ? '已备份' : '待备份'

  return (
    <div className="flex h-full min-h-0" style={{ background: 'transparent' }}>
      <GlobalShortcuts />
      <OnboardingWizard open={onboardingOpen} onClose={closeOnboarding} />
      {/* 左侧固定导航 */}
      <nav
        className="sidebar-shell relative flex shrink-0 flex-col overflow-hidden border-r border-line/80 transition-[width] duration-200"
        style={{ width: sidebarWidth }}
        aria-label="主导航"
      >
        <div
          className="sidebar-brand relative flex h-[var(--brand-height)] shrink-0 items-center gap-2.5 border-b border-line/80 px-3"
          title={APP_NAME}
        >
          <div className="relative shrink-0">
            <img src={logo} alt="" className="h-9 w-9 rounded-[9px] object-contain ring-1 ring-brand/25" />
            <span className="sidebar-brand-pulse" aria-hidden="true" />
          </div>
          {!collapsed ? (
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[15px] font-bold leading-none tracking-[0.16em] text-primary">KELDE 科尔德</span>
                <span className="rounded border border-brand/30 bg-brand/10 px-1 text-[9px] font-medium leading-4 text-brand">
                  v{APP_VERSION}
                </span>
              </div>
              <div className="mt-1 truncate text-[9px] font-medium tracking-[0.12em] text-tertiary">冷却设备技术平台</div>
            </div>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
          {NAV_GROUPS.map((group, groupIndex) => {
            const items = NAV_ITEMS.filter((item) => item.section === group.label)
            if (items.length === 0) return null
            const groupCollapsed = collapsedGroups.includes(group.label)
            return (
              <div
                key={group.label}
                className={
                  collapsed
                    ? groupIndex > 0
                      ? 'mt-2 border-t border-line/60 pt-2'
                      : ''
                    : groupIndex > 0
                      ? 'mt-2.5'
                      : ''
                }
              >
                {!collapsed ? (
                  <button
                    type="button"
                    aria-expanded={!groupCollapsed}
                    onClick={() => toggleGroup(group.label)}
                    className="flex w-full items-center justify-between gap-2 rounded-ctl px-2.5 pb-1 pt-1 text-left transition-colors hover:bg-surface2/70"
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-tertiary">
                      {collapsed ? group.label : group.label}
                    </span>
                    {!collapsed ? <span className="h-px flex-1 bg-gradient-to-r from-line via-line/50 to-transparent" aria-hidden="true" /> : null}
                    {!collapsed ? (
                      <span className="flex items-center gap-1 text-[9px] tracking-[0.1em] text-tertiary/70">
                        {groupCollapsed ? <ChevronRight size={11} aria-hidden="true" /> : <ChevronDown size={11} aria-hidden="true" />}
                      </span>
                    ) : null}
                  </button>
                ) : null}
                {!collapsed && groupCollapsed ? null : (
                  <div className="space-y-0.5">
                    {items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        title={item.hint ?? item.label}
                        aria-label={collapsed ? item.label : undefined}
                        className={({ isActive }) =>
                          `nav-link ${collapsed ? 'justify-center px-0 py-2' : ''} ${isActive ? 'nav-link-active' : ''}`
                        }
                      >
                        <NavIcon name={item.icon} />
                        {!collapsed ? <span className="truncate">{item.label}</span> : null}
                        {item.to === '/notifications' && unreadCount > 0 ? (
                          <span
                            className={`num shrink-0 rounded-full bg-critical px-1.5 text-[10px] font-semibold leading-4 text-white ${
                              collapsed ? 'absolute right-0.5 top-0.5 px-1' : 'ml-auto'
                            }`}
                          >
                            {unreadCount > 99 ? '99+' : unreadCount}
                          </span>
                        ) : null}
                        {!collapsed && item.planned ? (
                          <span className="ml-auto shrink-0 rounded border border-line bg-app-elevated px-1 text-[10px] leading-4 text-tertiary">
                            规划
                          </span>
                        ) : null}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div className="shrink-0 space-y-2 border-t border-line/80 p-2">
          {!collapsed ? (
            <button
              type="button"
              onClick={() => navigate('/settings')}
              title="查看系统与备份设置"
              className="w-full rounded-ctl border border-line bg-app-elevated/70 p-2.5 text-left transition-colors hover:border-brand/45 hover:bg-surface2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold tracking-[0.14em] text-tertiary">系统状态</span>
                <span className="flex items-center gap-1 text-[10px] text-tertiary">
                  <span className={`h-1.5 w-1.5 rounded-full ${serviceDot}`} aria-hidden="true" />
                  {serviceLabel}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[12px]">
                <Database size={13} className="shrink-0 text-tertiary" aria-hidden="true" />
                <span className="text-secondary">数据服务</span>
                <span className={`ml-auto font-medium ${serviceState === 'error' ? 'text-critical' : 'text-primary'}`}>
                  {serviceLabel}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-secondary" title={backupTitle}>
                <HardDrive size={13} className="shrink-0 text-tertiary" aria-hidden="true" />
                <span>备份</span>
                <span className="ml-auto flex items-center gap-1 text-tertiary">
                  <span className={`h-1.5 w-1.5 rounded-full ${backupDot}`} aria-hidden="true" />
                  {backupLabel}
                </span>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/settings')}
              title={`数据服务${serviceLabel} · 备份${backupLabel}`}
              aria-label={`系统状态：数据服务${serviceLabel}，备份${backupLabel}`}
              className="relative flex h-9 w-full items-center justify-center rounded-ctl border border-line bg-app-elevated text-tertiary transition-colors hover:border-brand/45 hover:text-brand"
            >
              <Database size={15} aria-hidden="true" />
              <span className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${serviceDot}`} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-ctl text-[12px] text-secondary transition-colors hover:bg-surface2 hover:text-primary"
            title={collapsed ? '展开侧栏' : '收起侧栏'}
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
          >
            <Icon icon={collapsed ? PanelLeftOpen : PanelLeftClose} size={15} />
            {!collapsed ? <span>收起侧栏</span> : null}
          </button>
        </div>
      </nav>

      {/* 右侧：顶栏 + 主工作区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="topbar-glass relative flex h-[var(--topbar-height)] shrink-0 items-center gap-3 border-b border-line/80 px-4">
          <div className="hidden min-w-0 shrink-0 lg:block lg:w-[176px] xl:w-[196px]">
            <div className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${serviceDot}`} aria-hidden="true" />
              <span className="truncate text-[13px] font-semibold tracking-[-0.1px] text-primary">{trail.title}</span>
            </div>
            <div className="mt-0.5 truncate pl-3 text-[10px] tracking-[0.04em] text-tertiary">{trail.path}</div>
          </div>

          <div className="flex min-w-0 flex-1 justify-center px-1">
            <SearchBox />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigate('/tasks')}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-ctl border border-line bg-surface2 px-2.5 text-[12px] text-secondary transition-colors hover:border-brand/50 hover:bg-surface3 hover:text-primary"
              title={workSummary ? `今日待办 ${workSummary.todayCount} 条 · 逾期 ${workSummary.overdueCount} 条` : '查看今日待办'}
            >
              <ListTodo size={14} className="text-tertiary" aria-hidden="true" />
              <span className="hidden xl:inline">今日</span>
              <span className="num font-semibold text-primary">{workSummary ? workSummary.todayCount : '—'}</span>
            </button>

            {workSummary && workSummary.overdueCount > 0 ? (
              <button
                type="button"
                onClick={() => navigate('/tasks?view=overdue')}
                className="hidden h-8 shrink-0 items-center gap-1 rounded-full border border-critical/45 bg-critical/10 px-2.5 text-[11.5px] text-critical transition-colors hover:bg-critical/20 lg:flex"
                title="查看逾期任务"
              >
                逾期 <span className="num font-semibold">{workSummary.overdueCount}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => navigate('/tasks?new=1')}
              className="btn-primary h-8 shrink-0 px-2.5 text-[12px]"
              title="新建任务"
            >
              <Plus size={14} aria-hidden="true" />
              <span className="hidden xl:inline">新建任务</span>
            </button>

            <div className="relative">
              <IconButton
                icon={Bell}
                label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
                variant="secondary"
                onClick={() => navigate('/notifications')}
              />
              {unreadCount > 0 ? (
                <span className="num pointer-events-none absolute -right-1 -top-1 min-w-[16px] rounded-full bg-critical px-1 text-center text-[10px] font-semibold leading-4 text-white">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-ctl border border-line bg-surface2 px-2.5 text-[12px] text-secondary transition-colors hover:border-brand/50 hover:bg-surface3 hover:text-primary"
              title={backupTitle}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${backupDot}`} aria-hidden="true" />
              <span className="hidden xl:inline">{backupShort}</span>
            </button>

            <IconButton
              icon={CircleHelp}
              label="本页帮助 (F1)"
              variant="secondary"
              onClick={() => navigate(`/help?topic=${encodeURIComponent(helpKeyForPath(location.pathname))}`)}
            />

            <IconButton icon={Settings} label="设置" variant="secondary" onClick={() => navigate('/settings')} />

            <span className="topbar-clock hidden shrink-0 text-[11px] text-secondary xl:inline">{clockNow.getFullYear()}-{String(clockNow.getMonth() + 1).padStart(2, '0')}-{String(clockNow.getDate()).padStart(2, '0')} {String(clockNow.getHours()).padStart(2, '0')}:{String(clockNow.getMinutes()).padStart(2, '0')}:{String(clockNow.getSeconds()).padStart(2, '0')} {WEEKDAY_FULL[clockNow.getDay()]}</span>
            <span className="topbar-user hidden shrink-0 items-center gap-1.5 md:flex" title="管理员 · 本地离线模式">
              <UserRound size={13} aria-hidden="true" />
              管理员
            </span>
            <span className="hidden shrink-0 rounded-full border border-line bg-surface2 px-2 py-0.5 text-[11px] text-tertiary 2xl:inline">
              v{APP_VERSION}
            </span>
          </div>
        </header>

        <main
          className="app-canvas min-w-0 flex-1 overflow-y-auto px-5 py-4 md:px-6 md:py-5"
          data-issue-anchor="page"
        >
          <ErrorBoundary key={location.pathname}>
            <div key={location.pathname} className="animate-page-in h-full min-h-0">
              <Outlet />
            </div>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}