import { useMemo, useState } from 'react'
import { Download, Plus, Printer, ShieldCheck, Trash2 } from 'lucide-react'
import type { Project, QualityEvent, QualityInspection, QualityStatus } from '@shared/types'
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, IconButton, PageTemplate, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { QUALITY_STATUS_LABEL } from '@shared/ledgerLabels'
import { filterQualityInspections } from '@shared/ledgerFilter'
import { QUALITY_URL_KEYS, buildQualityExportFilter } from '@shared/ledgerUrlFilter'
import { useUrlEnumFilter, useUrlStringFilter, useUrlTextFilter } from '@renderer/hooks/useUrlFilter'
import { CrudDialog, SectionCard, optionalText } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

type Filter = 'all' | QualityStatus
const QUALITY_STATUS_VALUES: readonly Filter[] = ['all', 'planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed']
/** 筛选条件写入 URL 用统一前缀，避免和其它页面参数重名 */
const URL_KEYS = QUALITY_URL_KEYS
const STATUS_LABEL = QUALITY_STATUS_LABEL
const STATUS_TONE: Record<QualityStatus, 'muted' | 'cyan' | 'danger' | 'warn' | 'blue' | 'ok'> = {
  planned: 'muted',
  in_progress: 'cyan',
  failed: 'danger',
  rectifying: 'warn',
  rechecking: 'blue',
  closed: 'ok'
}
const TRANSITIONS: Record<QualityStatus, { status: QualityStatus; label: string; primary?: boolean }[]> = {
  planned: [{ status: 'in_progress', label: '开始检验', primary: true }],
  in_progress: [
    { status: 'closed', label: '合格并关闭', primary: true },
    { status: 'failed', label: '判定不合格' }
  ],
  failed: [{ status: 'rectifying', label: '进入整改', primary: true }],
  rectifying: [{ status: 'rechecking', label: '提交复验', primary: true }],
  rechecking: [
    { status: 'closed', label: '复验合格关闭', primary: true },
    { status: 'failed', label: '再次不合格' }
  ],
  closed: []
}

export default function QualityPage(): JSX.Element {
  const [filter, setFilter] = useUrlEnumFilter<Filter>(URL_KEYS.status, QUALITY_STATUS_VALUES, 'all')
  const [projectFilterRaw, setProjectFilter] = useUrlStringFilter(URL_KEYS.project, 80)
  const [keyword, setKeyword] = useUrlTextFilter(URL_KEYS.keyword)
  const inspections = useApiData<QualityInspection[]>(() => window.api.business.quality.list(), [])
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  // URL 里带的项目 id 不在当前项目列表里（手改地址或已清理）时回退全部项目
  const projectFilter = projectFilterRaw && projects.data.some((item) => item.id === projectFilterRaw) ? projectFilterRaw : 'all'
  const [dialog, setDialog] = useState<{ open: boolean; item: QualityInspection | null }>({ open: false, item: null })
  const [transition, setTransition] = useState<{ item: QualityInspection; status: QualityStatus; label: string } | null>(null)
  const [eventsFor, setEventsFor] = useState<QualityInspection | null>(null)
  const [events, setEvents] = useState<QualityEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<QualityInspection | null>(null)
  const [busy, setBusy] = useState<'export' | 'print' | null>(null)

  const projectOptions = useMemo(
    () => [{ value: '', label: '不关联项目' }, ...projects.data.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))],
    [projects.data]
  )
  const scoped = projectFilter === 'all' ? inspections.data : inspections.data.filter((item) => item.projectId === projectFilter)
  const searched = filterQualityInspections(scoped, { keyword })
  const filtered = filterQualityInspections(searched, { status: filter })
  const count = (status: QualityStatus): number => searched.filter((item) => item.status === status).length
  const hasFilter = projectFilter !== 'all' || filter !== 'all' || keyword.trim() !== ''
  const clearFilters = (): void => {
    setProjectFilter('')
    setFilter('all')
    setKeyword('')
  }
  const exportFilter = buildQualityExportFilter({ projectId: projectFilter, status: filter, keyword })

  const openEvents = async (item: QualityInspection): Promise<void> => {
    setEventsFor(item)
    setEventsLoading(true)
    try {
      setEvents(await unwrap(window.api.business.quality.events(item.id)))
    } catch (err) {
      toastError(err instanceof Error ? err.message : '读取事件失败')
      setEvents([])
    } finally {
      setEventsLoading(false)
    }
  }

  const exportExcel = async (): Promise<void> => {
    setBusy('export')
    try {
      const result = await unwrap(window.api.business.quality.exportExcel(exportFilter))
      if (result.canceled) return
      const scopeText = hasFilter ? `（当前筛选 ${filtered.length} 条记录）` : ''
      toastSuccess(result.file ? `质量台账已导出${scopeText}：${result.file}` : `质量台账已导出${scopeText}`)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '导出失败')
    } finally {
      setBusy(null)
    }
  }

  const printLedger = async (): Promise<void> => {
    setBusy('print')
    try {
      const result = await unwrap(window.api.business.quality.print(exportFilter))
      if (result.printed) {
        toastSuccess(`质量台账已发送到打印机${hasFilter ? `（当前筛选 ${filtered.length} 条记录）` : ''}`)
      } else if (!result.canceled) toastError(result.message || '打印未完成')
    } catch (err) {
      toastError(err instanceof Error ? err.message : '打印失败')
    } finally {
      setBusy(null)
    }
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="QUALITY MANAGEMENT"
        title="质量管理"
        description="检验计划 → 检验任务 → 实测值 → 不合格 → 整改 → 复验 → 关闭。所有状态变化写入事件日志；系统只记录人工判定，不自动生成正式质量标准。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<Download size={14} />}
              disabled={busy !== null}
              title={hasFilter ? `按当前筛选导出（${filtered.length} 条记录）` : '导出全部检验记录 Excel'}
              onClick={() => void exportExcel()}
            >
              {busy === 'export' ? '导出中…' : hasFilter ? '导出当前筛选' : '导出 Excel'}
            </Button>
            <Button
              icon={<Printer size={14} />}
              disabled={busy !== null}
              title={hasFilter ? `按当前筛选打印（${filtered.length} 条记录）` : '打印全部检验记录'}
              onClick={() => void printLedger()}
            >
              {busy === 'print' ? '准备打印…' : hasFilter ? '打印当前筛选' : '打印台账'}
            </Button>
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => setDialog({ open: true, item: null })}>
              新建检验计划
            </Button>
          </div>
        }
      
    >

      <div className="tech-panel flex flex-wrap items-center gap-1.5 p-2.5" aria-label="质量检验流程">
        <div className="mr-1">
          <div className="section-label">INSPECTION FLOW</div>
          <div className="mt-0.5 text-[12px] font-medium text-primary">检验闭环</div>
        </div>
        {(['planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed'] as QualityStatus[]).map((status, index) => (
          <div key={status} className="flex items-center gap-1.5">
            {index > 0 ? <span className={`h-px w-4 ${count(status) > 0 ? 'bg-brand/50' : 'bg-line'}`} aria-hidden="true" /> : null}
            <button
              type="button"
              onClick={() => setFilter(status)}
              aria-pressed={filter === status}
              className={`flex items-center gap-1.5 rounded-ctl border px-2.5 py-1.5 text-[12px] transition-all ${
                filter === status
                  ? 'border-brand/55 bg-brand/10 text-brand shadow-[inset_2px_0_0_rgb(var(--accent-rgb))]'
                  : 'border-line/70 bg-app-elevated/50 text-secondary hover:border-brand/40 hover:text-primary'
              }`}
            >
              <span className="num text-[10px] opacity-70">{index + 1}</span>
              <span>{STATUS_LABEL[status]}</span>
              <span className="num rounded-full bg-app-elevated px-1.5 text-[10px] text-tertiary">{count(status)}</span>
            </button>
          </div>
        ))}
      </div>

      <Tabs<Filter>
        ariaLabel="质量检验状态筛选"
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'all', label: '全部', count: searched.length },
          { value: 'planned', label: '计划', count: count('planned') },
          { value: 'in_progress', label: '检验中', count: count('in_progress') },
          { value: 'failed', label: '不合格', count: count('failed') },
          { value: 'rectifying', label: '整改', count: count('rectifying') },
          { value: 'rechecking', label: '待复验', count: count('rechecking') },
          { value: 'closed', label: '已关闭', count: count('closed') }
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <select
          className="input h-8 w-[220px] text-[12px]"
          value={projectFilter}
          onChange={(event) => setProjectFilter(event.target.value === 'all' ? '' : event.target.value)}
          aria-label="按项目筛选检验记录"
        >
          <option value="all">全部项目</option>
          {projects.data.map((item) => (
            <option key={item.id} value={item.id}>
              {item.code} {item.name}
            </option>
          ))}
        </select>
        <div className="relative min-w-[220px] max-w-[300px] flex-1">
          <input
            className="input h-8 pr-8 text-[12px]"
            placeholder="搜索项目 / 依据 / 实测值 / 结果说明"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="搜索检验记录"
          />
          {keyword ? (
            <button
              type="button"
              aria-label="清空关键字"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[14px] text-slate-400 hover:text-slate-700"
              onClick={() => setKeyword('')}
            >
              ×
            </button>
          ) : null}
        </div>
        <span className="text-[12px] text-slate-500">
          当前 {filtered.length} 条 / 项目内 {searched.length} 条 / 全部 {inspections.data.length} 条
        </span>
        {hasFilter ? (
          <Button size="sm" variant="ghost" onClick={clearFilters}>
            清空筛选
          </Button>
        ) : null}
      </div>

      <SectionCard title="检验记录" description="口径：quality_inspections 状态机与 quality_events 事件记录；实测值、结果说明由检验人员手工录入。">
        {inspections.loading ? (
          <Skeleton className="h-[180px]" />
        ) : inspections.error ? (
          <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-slate-500">
            <span>{inspections.error}</span>
            <Button onClick={inspections.reload}>重试</Button>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title={inspections.data.length === 0 ? '没有检验记录' : '当前筛选下没有记录'}
            description={
              inspections.data.length === 0
                ? '新建检验计划，填写检验项目、依据和计划日期；检验后录入实测值并按流程流转。'
                : '换个状态标签或关键字，或清空项目筛选再看看。'
            }
            action={
              inspections.data.length > 0 && hasFilter ? (
                <Button size="sm" onClick={clearFilters}>
                  清空筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => (
              <div key={item.id} className="rounded-ctl border border-line bg-raised/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                      <span className="text-[14px] font-medium text-slate-800">{item.title}</span>
                      {item.projectCode ? <Badge tone="blue">{item.projectCode}</Badge> : null}
                      {item.plannedDate ? <span className="num text-[12px] text-slate-500">计划 {item.plannedDate}</span> : null}
                    </div>
                    {item.standardNote ? <div className="mt-1.5 text-[12px] text-slate-500">依据：{item.standardNote}</div> : null}
                    {item.measuredValue ? <div className="mt-1 text-[12px] text-slate-600">实测值：{item.measuredValue}</div> : null}
                    {item.resultNote ? <div className="mt-1 text-[12px] text-slate-500">结果说明：{item.resultNote}</div> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TRANSITIONS[item.status].map((action) => (
                      <Button
                        key={action.status}
                        size="sm"
                        variant={action.primary ? 'primary' : 'secondary'}
                        onClick={() => setTransition({ item, status: action.status, label: action.label })}
                      >
                        {action.label}
                      </Button>
                    ))}
                    <Button size="sm" onClick={() => void openEvents(item)}>
                      事件记录
                    </Button>
                    <Button size="sm" onClick={() => setDialog({ open: true, item })}>
                      编辑
                    </Button>
                    <IconButton icon={Trash2} label="删除检验记录" variant="danger" size="sm" onClick={() => setRemoveTarget(item)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <CrudDialog
        open={dialog.open}
        title={dialog.item ? '编辑检验记录' : '新建检验计划'}
        initial={{
          projectId: dialog.item?.projectId ?? '',
          title: dialog.item?.title ?? '',
          standardNote: dialog.item?.standardNote ?? '',
          plannedDate: dialog.item?.plannedDate ?? '',
          measuredValue: dialog.item?.measuredValue ?? '',
          resultNote: dialog.item?.resultNote ?? '',
          status: dialog.item?.status ?? 'planned'
        }}
        fields={[
          { name: 'title', label: '检验项目', required: true },
          { name: 'projectId', label: '关联项目', type: 'select', options: projectOptions },
          { name: 'plannedDate', label: '计划日期', type: 'date' },
          {
            name: 'standardNote',
            label: '检验依据 / 标准（人工填写）',
            type: 'textarea',
            placeholder: '如图纸要求、工艺文件编号或客户技术协议条款'
          },
          { name: 'measuredValue', label: '实测值', type: 'textarea' },
          { name: 'resultNote', label: '结果说明', type: 'textarea' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))
          }
        ]}
        onClose={() => setDialog({ open: false, item: null })}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.quality.save({
              id: dialog.item?.id,
              projectId: optionalText(values.projectId),
              title: values.title,
              standardNote: optionalText(values.standardNote),
              plannedDate: optionalText(values.plannedDate),
              measuredValue: optionalText(values.measuredValue),
              resultNote: optionalText(values.resultNote),
              status: values.status as QualityStatus
            })
          )
          toastSuccess('检验记录已保存')
          inspections.reload()
        }}
      />

      <CrudDialog
        open={Boolean(transition)}
        title={transition ? `${transition.label}：${transition.item.title}` : ''}
        initial={{ note: '' }}
        fields={[{ name: 'note', label: '处理说明（可留空）', type: 'textarea', wide: true, placeholder: '例如：实测值、整改措施、复验结果等' }]}
        onClose={() => setTransition(null)}
        onSubmit={async (values) => {
          if (!transition) return
          await unwrap(window.api.business.quality.setStatus(transition.item.id, transition.status, optionalText(values.note)))
          toastSuccess(`已${transition.label}`)
          inspections.reload()
        }}
      />

      <Dialog
        open={Boolean(eventsFor)}
        title={`事件记录${eventsFor ? ` · ${eventsFor.title}` : ''}`}
        width={560}
        onClose={() => setEventsFor(null)}
        footer={<Button onClick={() => setEventsFor(null)}>关闭</Button>}
      >
        {eventsLoading ? (
          <Skeleton className="h-[120px]" />
        ) : events.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-slate-500">暂无事件记录</div>
        ) : (
          <ol className="space-y-2">
            {events.map((event) => (
              <li key={event.id} className="rounded-ctl border border-line bg-raised/60 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-slate-800">{event.action}</span>
                  <span className="num text-[11px] text-slate-400">{formatDateTime(event.createdAt)}</span>
                </div>
                {event.note ? <div className="mt-1 text-[12px] text-slate-500">{event.note}</div> : null}
              </li>
            ))}
          </ol>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="删除检验记录"
        impact={<span>将删除检验记录「{removeTarget?.title}」及其事件日志。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            await unwrap(window.api.business.quality.remove(removeTarget.id))
            toastSuccess('已归档，可在「归档记录」里恢复')
            setRemoveTarget(null)
            inspections.reload()
          } catch (err) {
            toastError(err instanceof Error ? err.message : '删除失败')
          }
        }}
      >
        删除为归档处理，不会物理删除，可在「归档记录」恢复。
      </ConfirmDialog>
    </PageTemplate>
  )
}