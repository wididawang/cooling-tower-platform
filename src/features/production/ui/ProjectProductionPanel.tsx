import { Link } from 'react-router-dom'
import { ArrowRight, ClipboardCheck, Scissors, PanelsTopLeft } from 'lucide-react'
import { Badge, Button, EmptyState } from '@renderer/components/ui'
import { useApiData } from '@features/business/ui/useApiData'
import type { AssemblyRecord, CuttingBatch, PartRevision, ProductionEvent } from '@features/production/types'
import { BATCH_STATUS_LABEL, ASSEMBLY_STATUS_LABEL, formatDateTime, formatQty } from '@features/production/ui/ProductionShared'

const KEY = 'production.selectedProjectId'

/** 项目详情里的生产进度视图：板件 revision → 切割批次 → 组装记录，以及生产时间线 */
export default function ProjectProductionPanel({ projectId }: { projectId: string }): JSX.Element {
  const revisions = useApiData<PartRevision[]>(() => window.api.business.production.revisions(projectId), [], [projectId])
  const batches = useApiData<CuttingBatch[]>(() => window.api.business.production.batches(projectId), [], [projectId])
  const assembly = useApiData<AssemblyRecord[]>(() => window.api.business.production.assemblyRecords(projectId), [], [projectId])
  const timeline = useApiData<ProductionEvent[]>(() => window.api.business.production.timeline(projectId), [], [projectId])

  const remember = (): void => {
    try {
      localStorage.setItem(KEY, projectId)
    } catch {
      /* ignore */
    }
  }

  const stats: { label: string; value: string; to: string; icon: JSX.Element }[] = [
    {
      label: '板件版本',
      value: `${revisions.data.filter((r) => r.status === 'confirmed').length} 已确认 / ${revisions.data.length} 总`,
      to: '/parts',
      icon: <PanelsTopLeft size={15} />
    },
    {
      label: '切割批次',
      value: `${batches.data.filter((b) => b.status === 'completed').length} 已完工 / ${batches.data.length} 总`,
      to: '/cut-batches',
      icon: <Scissors size={15} />
    },
    {
      label: '组装记录',
      value: `${assembly.data.filter((r) => r.status !== 'open').length} 已关闭 / ${assembly.data.length} 总`,
      to: '/assembly',
      icon: <ClipboardCheck size={15} />
    }
  ]

  return (
    <div className="space-y-4 p-4">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        {stats.map((item) => (
          <Link
            key={item.label}
            to={item.to}
            onClick={remember}
            className="flex items-center justify-between rounded-ctl border border-line bg-raised/40 p-3 transition hover:border-accent/60"
          >
            <div>
              <div className="flex items-center gap-1.5 text-[12px] text-slate-500">{item.icon}{item.label}</div>
              <div className="mt-1 text-[15px] font-semibold text-slate-900">{item.value}</div>
            </div>
            <ArrowRight size={15} className="text-slate-400" />
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="rounded-ctl border border-line bg-surface p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-medium text-slate-800">板件版本</div>
            <Link to="/parts" onClick={remember}><Button size="sm" variant="ghost">进入板件清单</Button></Link>
          </div>
          {revisions.data.length === 0 ? <div className="text-[12px] text-slate-400">暂无板件版本</div> : (
            <div className="space-y-1.5">
              {revisions.data.map((rev) => (
                <div key={rev.id} className="flex items-center justify-between gap-2 rounded border border-line/70 px-2 py-1.5 text-[12px]">
                  <div>
                    <span className="font-medium text-slate-800">{rev.revisionNo}</span>
                    <span className="ml-2 text-slate-500">{rev.itemCount} 项 · 数量 {formatQty(rev.totalQty)}</span>
                  </div>
                  <Badge tone={rev.status === 'confirmed' ? 'ok' : 'cyan'}>{rev.status === 'confirmed' ? '已确认' : '草稿'}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-ctl border border-line bg-surface p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-medium text-slate-800">切割批次</div>
            <Link to="/cut-batches" onClick={remember}><Button size="sm" variant="ghost">进入切割批次</Button></Link>
          </div>
          {batches.data.length === 0 ? <div className="text-[12px] text-slate-400">暂无切割批次</div> : (
            <div className="space-y-1.5">
              {batches.data.map((batch) => (
                <div key={batch.id} className="flex items-center justify-between gap-2 rounded border border-line/70 px-2 py-1.5 text-[12px]">
                  <div>
                    <span className="font-medium text-slate-800">{batch.batchNo}</span>
                    <span className="ml-2 text-slate-500">已切 {formatQty(batch.totalCompleted)} / 计划 {formatQty(batch.totalPlanned)}</span>
                  </div>
                  <Badge tone={batch.status === 'completed' ? 'ok' : batch.status === 'cancelled' ? 'danger' : 'cyan'}>{BATCH_STATUS_LABEL[batch.status]}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-ctl border border-line bg-surface p-3">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-medium text-slate-800">组装记录</div>
            <Link to="/assembly" onClick={remember}><Button size="sm" variant="ghost">进入组装核对</Button></Link>
          </div>
          {assembly.data.length === 0 ? <div className="text-[12px] text-slate-400">暂无组装记录</div> : (
            <div className="space-y-1.5">
              {assembly.data.map((record) => (
                <div key={record.id} className="flex items-center justify-between gap-2 rounded border border-line/70 px-2 py-1.5 text-[12px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-800">{record.title}</div>
                    <div className="text-slate-500">待检 {record.pendingCount} · 不合格 {record.failedCount} · 豁免 {record.waivedItemCount}</div>
                  </div>
                  <Badge tone={record.status === 'completed' ? 'ok' : record.status === 'waived' ? 'warn' : 'cyan'}>{ASSEMBLY_STATUS_LABEL[record.status]}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-ctl border border-line bg-surface p-3">
        <div className="mb-2 text-[13px] font-medium text-slate-800">生产时间线（板件 / 切割 / 组装审计事件）</div>
        {timeline.data.length === 0 ? (
          <EmptyState title="暂无生产事件" description="在板件清单、切割批次或组装核对中执行操作后，会自动记录到项目时间线。" />
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-auto">
            {timeline.data.map((event) => (
              <div key={event.id} className="flex flex-wrap items-baseline gap-2 border-b border-line/50 pb-1.5 text-[12px]">
                <span className="w-36 shrink-0 text-slate-400">{formatDateTime(event.createdAt)}</span>
                <Badge tone="cyan">{event.entityType}</Badge>
                <span className="font-medium text-slate-800">{event.action}</span>
                <span className="text-slate-600">{event.detail}</span>
                <span className="text-slate-400">· {event.operator ?? '本机操作人'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}