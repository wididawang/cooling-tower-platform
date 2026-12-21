import { useMemo, useState } from 'react'
import { CheckCircle2, ClipboardList, Plus, Trash2, Wand2 } from 'lucide-react'
import type { MilestoneStatus, Project, ProjectDeliverable, ProjectMilestone } from '@shared/types'
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, PageTemplate, Progress, Skeleton } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { CrudDialog, SectionCard, optionalText, parseNumber } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

const STATUS_LABEL: Record<string, string> = { planned: '计划中', in_progress: '进行中', done: '已完成', blocked: '受阻' }
const STATUS_TONE: Record<string, 'muted' | 'cyan' | 'ok' | 'danger'> = { planned: 'muted', in_progress: 'cyan', done: 'ok', blocked: 'danger' }
const DELIVERY_LABEL: Record<string, string> = { pending: '未准备', ready: '待交付', delivered: '已交付' }

export default function MilestonesPage(): JSX.Element {
  const [projectFilter, setProjectFilter] = useState('all')
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  const milestones = useApiData<ProjectMilestone[]>(() => window.api.business.milestones.list(projectFilter === 'all' ? undefined : projectFilter), [], [projectFilter])
  const [deliveryProjectId, setDeliveryProjectId] = useState('')
  const deliverables = useApiData<ProjectDeliverable[]>(
    () => (deliveryProjectId ? window.api.business.milestones.deliverables(deliveryProjectId) : Promise.resolve({ ok: true as const, data: [] })),
    [],
    [deliveryProjectId]
  )
  const [editMilestone, setEditMilestone] = useState<{ open: boolean; item: ProjectMilestone | null }>({ open: false, item: null })
  const [editDeliverable, setEditDeliverable] = useState<{ open: boolean; item: ProjectDeliverable | null }>({ open: false, item: null })
  const [removeMilestone, setRemoveMilestone] = useState<ProjectMilestone | null>(null)
  const [removeDeliverable, setRemoveDeliverable] = useState<ProjectDeliverable | null>(null)
  const [busy, setBusy] = useState('')

  const projectOptions = useMemo(() => projects.data.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` })), [projects.data])
  const stats = useMemo(() => {
    const list = milestones.data
    return {
      total: list.length,
      done: list.filter((m) => m.status === 'done').length,
      active: list.filter((m) => m.status === 'in_progress').length,
      blocked: list.filter((m) => m.status === 'blocked').length
    }
  }, [milestones.data])

  const reloadAll = (): void => {
    milestones.reload()
    deliverables.reload()
  }

  const saveMilestone = async (values: Record<string, string>): Promise<void> => {
    await unwrap(
      window.api.business.milestones.save({
        id: editMilestone.item?.id,
        projectId: values.projectId,
        title: values.title,
        dueDate: optionalText(values.dueDate),
        status: (values.status || 'planned') as MilestoneStatus,
        progress: Math.round(parseNumber(values.progress, 0)),
        riskNote: optionalText(values.riskNote)
      })
    )
    toastSuccess('里程碑已保存')
    milestones.reload()
  }

  const saveDeliverable = async (values: Record<string, string>): Promise<void> => {
    await unwrap(
      window.api.business.milestones.saveDeliverable({
        id: editDeliverable.item?.id,
        projectId: values.projectId,
        title: values.title,
        status: values.status || 'pending',
        note: optionalText(values.note)
      })
    )
    toastSuccess('交付项已保存')
    deliverables.reload()
  }

  const generateTask = async (item: ProjectMilestone): Promise<void> => {
    setBusy(item.id)
    try {
      await unwrap(window.api.business.milestones.generateTask(item.id))
      toastSuccess('已生成任务（重复点击不会重复创建）')
    } catch (err) {
      toastError(err instanceof Error ? err.message : '生成任务失败')
    } finally {
      setBusy('')
    }
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="MILESTONES"
        title="项目里程碑"
        description="按项目设置里程碑、更新进度与风险，一键生成关联任务；里程碑到期或受阻会进入通知中心。下方可按项目维护交付清单。"
        actions={
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setEditMilestone({ open: true, item: null })}>
            新建里程碑
          </Button>
        }
      
    >

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: '里程碑总数', value: stats.total, tone: 'cyan' as const },
          { label: '进行中', value: stats.active, tone: 'blue' as const },
          { label: '已完成', value: stats.done, tone: 'ok' as const },
          { label: '受阻', value: stats.blocked, tone: stats.blocked > 0 ? ('danger' as const) : ('muted' as const) }
        ].map((item) => (
          <Card key={item.label} padded>
            <div className="text-[12px] text-slate-500">{item.label}</div>
            <div className="mt-2 flex items-center gap-2">
              <span className="num text-[26px] font-semibold text-slate-900">{item.value}</span>
              <Badge tone={item.tone}>{item.label}</Badge>
            </div>
          </Card>
        ))}
      </div>

      <SectionCard
        title="里程碑列表"
        description="口径：来自 project_milestones，按项目里程碑顺序展示；进度 0–100%。"
        actions={
          <select className="input h-8 min-w-[220px] text-[12px]" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
            <option value="all">全部项目</option>
            {projects.data.map((project) => (
              <option key={project.id} value={project.id}>
                {project.code} {project.name}
              </option>
            ))}
          </select>
        }
      >
        {milestones.loading ? (
          <Skeleton className="h-[180px]" />
        ) : milestones.error ? (
          <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-slate-500">
            <span>{milestones.error}</span>
            <Button onClick={milestones.reload}>重试</Button>
          </div>
        ) : milestones.data.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="还没有里程碑"
            description="点击右上角「新建里程碑」并选择项目；没有可选项目时请先到「项目台账」创建项目。"
            action={
              projectOptions.length > 0 ? (
                <Button variant="primary" icon={<Plus size={14} />} onClick={() => setEditMilestone({ open: true, item: null })}>
                  新建里程碑
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-auto">
            <table className="data-table w-full min-w-[920px]">
              <thead>
                <tr>
                  <th>项目</th>
                  <th>里程碑</th>
                  <th className="w-[110px]">计划日期</th>
                  <th className="w-[100px]">状态</th>
                  <th className="w-[140px]">进度</th>
                  <th>风险说明</th>
                  <th className="w-[170px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {milestones.data.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="font-medium text-slate-800">{item.projectCode ?? '—'}</div>
                      <div className="truncate text-[11px] text-slate-500">{item.projectName ?? ''}</div>
                    </td>
                    <td className="font-medium text-slate-800">{item.title}</td>
                    <td className="num">{item.dueDate ?? '—'}</td>
                    <td>
                      <Badge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                    </td>
                    <td>
                      <Progress value={item.progress} tone={item.status === 'blocked' ? 'danger' : item.status === 'done' ? 'ok' : 'brand'} showValue />
                    </td>
                    <td className="max-w-[220px] truncate text-slate-500" title={item.riskNote ?? ''}>
                      {item.riskNote || '—'}
                    </td>
                    <td>
                      <div className="flex items-center gap-1">
                        <Button size="sm" icon={<Wand2 size={13} />} loading={busy === item.id} onClick={() => void generateTask(item)}>
                          生成任务
                        </Button>
                        <IconButton icon={CheckCircle2} label="编辑里程碑" variant="secondary" size="sm" onClick={() => setEditMilestone({ open: true, item })} />
                        <IconButton icon={Trash2} label="删除里程碑" variant="danger" size="sm" onClick={() => setRemoveMilestone(item)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="交付清单"
        description="按项目维护交付物准备、交付状态；状态只记录人工确认结果，不自动判定。"
        actions={
          <>
            <select
              className="input h-8 min-w-[220px] text-[12px]"
              value={deliveryProjectId}
              onChange={(event) => setDeliveryProjectId(event.target.value)}
            >
              <option value="">选择项目</option>
              {projects.data.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.code} {project.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={13} />}
              disabled={!deliveryProjectId}
              onClick={() => setEditDeliverable({ open: true, item: null })}
            >
              新增交付项
            </Button>
          </>
        }
      >
        {!deliveryProjectId ? (
          <div className="py-8 text-center text-[12px] text-slate-500">先选择项目后查看或维护交付清单。</div>
        ) : deliverables.loading ? (
          <Skeleton className="h-[120px]" />
        ) : deliverables.data.length === 0 ? (
          <EmptyState title="该项目还没有交付项" description="可添加竣工资料、发货清单、随机文件、验收单等交付项。" />
        ) : (
          <div className="overflow-auto">
            <table className="data-table w-full min-w-[640px]">
              <thead>
                <tr>
                  <th>交付项</th>
                  <th className="w-[140px]">状态</th>
                  <th>备注</th>
                  <th className="w-[96px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {deliverables.data.map((item) => (
                  <tr key={item.id}>
                    <td className="font-medium text-slate-800">{item.title}</td>
                    <td>
                      <select
                        className="input h-7 text-[12px]"
                        value={item.status}
                        onChange={(event) => {
                          void unwrap(
                            window.api.business.milestones.saveDeliverable({
                              id: item.id,
                              projectId: item.projectId,
                              title: item.title,
                              status: event.target.value,
                              note: item.note
                            })
                          )
                            .then(() => deliverables.reload())
                            .catch((err: unknown) => toastError(err instanceof Error ? err.message : '更新失败'))
                        }}
                      >
                        {Object.entries(DELIVERY_LABEL).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="text-slate-500">{item.note || '—'}</td>
                    <td>
                      <div className="flex items-center gap-1">
                        <Button size="sm" onClick={() => setEditDeliverable({ open: true, item })}>
                          编辑
                        </Button>
                        <IconButton icon={Trash2} label="删除交付项" variant="danger" size="sm" onClick={() => setRemoveDeliverable(item)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <CrudDialog
        open={editMilestone.open}
        title={editMilestone.item ? '编辑里程碑' : '新建里程碑'}
        initial={{
          projectId: editMilestone.item?.projectId ?? (projectFilter !== 'all' ? projectFilter : projectOptions[0]?.value ?? ''),
          title: editMilestone.item?.title ?? '',
          dueDate: editMilestone.item?.dueDate ?? '',
          status: editMilestone.item?.status ?? 'planned',
          progress: String(editMilestone.item?.progress ?? 0),
          riskNote: editMilestone.item?.riskNote ?? ''
        }}
        fields={[
          {
            name: 'projectId',
            label: '关联项目',
            type: 'select',
            required: true,
            options: [{ value: '', label: '请选择项目' }, ...projectOptions]
          },
          { name: 'title', label: '里程碑名称', required: true, wide: true },
          { name: 'dueDate', label: '计划日期', type: 'date' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))
          },
          { name: 'progress', label: '进度（0–100）', type: 'number' },
          { name: 'riskNote', label: '风险说明', type: 'textarea' }
        ]}
        onClose={() => setEditMilestone({ open: false, item: null })}
        onSubmit={saveMilestone}
      />

      <CrudDialog
        open={editDeliverable.open}
        title={editDeliverable.item ? '编辑交付项' : '新增交付项'}
        initial={{
          projectId: editDeliverable.item?.projectId ?? deliveryProjectId,
          title: editDeliverable.item?.title ?? '',
          status: editDeliverable.item?.status ?? 'pending',
          note: editDeliverable.item?.note ?? ''
        }}
        fields={[
          { name: 'projectId', label: '关联项目', type: 'select', required: true, options: [{ value: '', label: '请选择项目' }, ...projectOptions] },
          { name: 'title', label: '交付项名称', required: true },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(DELIVERY_LABEL).map(([value, label]) => ({ value, label }))
          },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setEditDeliverable({ open: false, item: null })}
        onSubmit={saveDeliverable}
      />

      <ConfirmDialog
        open={Boolean(removeMilestone)}
        title="删除里程碑"
        impact={<span>将删除里程碑「{removeMilestone?.title}」，已生成的任务不受影响。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveMilestone(null)}
        onConfirm={async () => {
          if (!removeMilestone) return
          try {
            await unwrap(window.api.business.milestones.remove(removeMilestone.id))
            toastSuccess('已删除')
            setRemoveMilestone(null)
            reloadAll()
          } catch (err) {
            toastError(err instanceof Error ? err.message : '删除失败')
          }
        }}
      >
        删除后不可恢复，关联通知会标记为失效。
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(removeDeliverable)}
        title="删除交付项"
        impact={<span>将删除交付项「{removeDeliverable?.title}」。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveDeliverable(null)}
        onConfirm={async () => {
          if (!removeDeliverable) return
          try {
            await unwrap(window.api.business.milestones.removeDeliverable(removeDeliverable.id))
            toastSuccess('已删除')
            setRemoveDeliverable(null)
            deliverables.reload()
          } catch (err) {
            toastError(err instanceof Error ? err.message : '删除失败')
          }
        }}
      >
        删除后不可恢复。
      </ConfirmDialog>
    </PageTemplate>
  )
}