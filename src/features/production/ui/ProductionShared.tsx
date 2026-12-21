import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClipboardList, FolderKanban, Scissors, ShieldCheck } from 'lucide-react'
import { Badge, EmptyState } from '@renderer/components/ui'
import type { Project } from '@shared/types'
import { useApiData } from '@features/business/ui/useApiData'

export type ProductionStep = 'parts' | 'cutting' | 'assembly'

const PRODUCTION_STEPS: { key: ProductionStep; label: string; hint: string; to: string; icon: typeof ClipboardList }[] = [
  { key: 'parts', label: '板件清单', hint: '版本与板件复核', to: '/parts', icon: ClipboardList },
  { key: 'cutting', label: '切割批次', hint: '批次与文件校验', to: '/cut-batches', icon: Scissors },
  { key: 'assembly', label: '组装核对', hint: '逐项检查与签核', to: '/assembly', icon: ShieldCheck }
]

/** 生产执行三步流程条：统一出现在板件、切割、组装页顶部，只做导航与当前位置提示，不改变业务状态 */
export function ProductionFlow({ active }: { active: ProductionStep }): JSX.Element {
  const activeIndex = PRODUCTION_STEPS.findIndex((step) => step.key === active)
  return (
    <nav className="tech-panel flex flex-wrap items-center gap-2 p-2.5" aria-label="生产执行流程">
      <div className="mr-1">
        <div className="section-label">PRODUCTION FLOW</div>
        <div className="mt-0.5 text-[12px] font-medium text-primary">生产执行流程</div>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {PRODUCTION_STEPS.map((step, index) => {
          const isActive = step.key === active
          const isDone = index < activeIndex
          const StepIcon = step.icon
          return (
            <div key={step.key} className="flex min-w-0 items-center gap-1.5">
              {index > 0 ? (
                <span
                  className={`hidden h-px w-5 sm:block ${isDone || isActive ? 'bg-brand/60' : 'bg-line'}`}
                  aria-hidden="true"
                />
              ) : null}
              <Link
                to={step.to}
                aria-current={isActive ? 'step' : undefined}
                className={`group flex items-center gap-2 rounded-ctl border px-2.5 py-1.5 text-[12px] transition-all ${
                  isActive
                    ? 'border-brand/55 bg-brand/10 text-brand shadow-[inset_2px_0_0_rgb(var(--accent-rgb))]'
                    : isDone
                      ? 'border-line bg-app-elevated/70 text-secondary hover:border-brand/40 hover:text-primary'
                      : 'border-line/70 bg-app-elevated/40 text-tertiary hover:border-brand/40 hover:text-primary'
                }`}
              >
                <StepIcon size={13} aria-hidden="true" />
                <span className="flex items-center gap-1.5">
                  <span className="num text-[10px] opacity-70">{index + 1}</span>
                  <span className={isActive ? 'font-medium' : ''}>{step.label}</span>
                </span>
                <span className="hidden text-[10.5px] opacity-70 lg:inline">{step.hint}</span>
              </Link>
            </div>
          )
        })}
      </div>
      <span className="hidden text-[11px] text-tertiary xl:inline">按「板件 → 切割 → 组装」顺序流转，各模块数据独立留痕</span>
    </nav>
  )
}

const PROJECT_KEY = 'production.selectedProjectId'

export function useProductionProject(): {
  projects: Project[]
  projectId: string
  setProjectId: (id: string) => void
  project: Project | null
  loading: boolean
  error: string | null
} {
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  const [projectId, setProjectIdState] = useState<string>(() => {
    try {
      return localStorage.getItem(PROJECT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (projectId && projects.data.some((item) => item.id === projectId)) return
    if (projects.data.length > 0) {
      const next = projects.data[0]?.id ?? ''
      setProjectIdState(next)
      try {
        localStorage.setItem(PROJECT_KEY, next)
      } catch {
        /* ignore */
      }
    }
  }, [projectId, projects.data])
  const setProjectId = (id: string): void => {
    setProjectIdState(id)
    try {
      localStorage.setItem(PROJECT_KEY, id)
    } catch {
      /* ignore */
    }
  }
  return {
    projects: projects.data,
    projectId,
    setProjectId,
    project: projects.data.find((item) => item.id === projectId) ?? null,
    loading: projects.loading,
    error: projects.error
  }
}

export function ProjectPicker({
  projects,
  projectId,
  onChange
}: {
  projects: Project[]
  projectId: string
  onChange: (id: string) => void
}): JSX.Element {
  if (projects.length === 0) {
    return <span className="text-[12px] text-slate-400">还没有项目，请先到项目台账创建项目</span>
  }
  return (
    <label className="flex items-center gap-2 text-[12px] text-slate-500">
      <FolderKanban size={14} />
      当前项目
      <select
        aria-label="当前项目"
        className="h-9 min-w-[260px] rounded-ctl border border-line bg-surface px-2 text-[13px] text-slate-900 outline-none focus:border-accent"
        value={projectId}
        onChange={(event) => onChange(event.target.value)}
      >
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.code} · {project.name}
          </option>
        ))}
      </select>
    </label>
  )
}

export function NoProject(): JSX.Element {
  return (
    <div className="tech-panel p-6">
      <EmptyState icon={FolderKanban} title="请选择或先创建项目" description="板件清单、切割批次和组装记录都归属于具体项目；请先在项目台账创建项目，再回到本页。" />
    </div>
  )
}

export const REVISION_STATUS_LABEL: Record<string, string> = { draft: '草稿', confirmed: '已确认锁定' }
export const REVIEW_STATUS_LABEL: Record<string, string> = { pending: '待复核', approved: '已通过', rejected: '已驳回' }
export const BATCH_STATUS_LABEL: Record<string, string> = {
  planned: '已计划',
  in_progress: '切割中',
  completed: '已完工',
  cancelled: '已取消'
}
export const ASSEMBLY_STATUS_LABEL: Record<string, string> = { open: '核对中', completed: '已签核', waived: '已豁免' }
export const ASSEMBLY_RESULT_LABEL: Record<string, string> = {
  pending: '待检查',
  pass: '合格',
  fail: '不合格',
  waived: '豁免'
}

export function statusTone(status: string): 'ok' | 'warn' | 'danger' | 'muted' | 'cyan' {
  if (['confirmed', 'completed', 'approved', 'pass', 'ok'].includes(status)) return 'ok'
  if (['in_progress', 'open', 'pending', 'changed'].includes(status)) return 'cyan'
  if (['rejected', 'fail', 'missing', 'cancelled'].includes(status)) return 'danger'
  if (['waived', 'partial'].includes(status)) return 'warn'
  return 'muted'
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

export function formatQty(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}

export function Field({
  label,
  children,
  className = ''
}: {
  label: string
  children: React.ReactNode
  className?: string
}): JSX.Element {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[12px] text-slate-500">{label}</span>
      {children}
    </label>
  )
}

export function BadgeFor({ status }: { status: string }): JSX.Element {
  return <Badge tone={statusTone(status)}>{status}</Badge>
}