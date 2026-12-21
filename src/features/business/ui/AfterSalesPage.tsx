import { useEffect, useMemo, useState } from 'react'
import { Download, Plus, Printer, Trash2, Wrench } from 'lucide-react'
import type { AfterSalesEquipment, AfterSalesEvent, AfterSalesWorkOrder, Project, WorkOrderStatus } from '@shared/types'
import { Badge, Button, ConfirmDialog, Dialog, EmptyState, IconButton, PageTemplate, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { closeDaysCaliber, type WorkOrderEventStats } from '@shared/workOrderStats'
import { WORK_ORDER_STATUS_LABEL } from '@shared/ledgerLabels'
import { filterEquipment, filterWorkOrders, type WorkOrderStatusFilter } from '@shared/ledgerFilter'
import { AFTER_SALES_TAB_VALUES, AFTER_SALES_URL_KEYS, buildAfterSalesExportFilter, type AfterSalesTab } from '@shared/ledgerUrlFilter'
import { useUrlEnumFilter, useUrlStringFilter, useUrlTextFilter } from '@renderer/hooks/useUrlFilter'
import { CrudDialog, SectionCard, optionalText } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

type TabKey = AfterSalesTab
const TAB_VALUES: readonly TabKey[] = AFTER_SALES_TAB_VALUES
const ORDER_STATUS_VALUES: readonly WorkOrderStatusFilter[] = ['all', 'open', 'in_progress', 'reviewing', 'closed']
/** 筛选条件写入 URL 用统一前缀，避免和其它页面参数重名；tab 用 as.tab，同时兼容旧的裸 tab 参数 */
const URL_KEYS = AFTER_SALES_URL_KEYS
const EMPTY_STATS: WorkOrderEventStats = { total: 0, open: 0, closed: 0, avgCloseDays: null, eventSamples: 0, estimatedSamples: 0, unknownActions: {} }
const caliberText = (stats: WorkOrderEventStats, label: string): string => closeDaysCaliber(stats).replace(/^已关闭工单按/, `${label}按`)
const STATUS_LABEL = WORK_ORDER_STATUS_LABEL
const STATUS_TONE: Record<WorkOrderStatus, 'muted' | 'cyan' | 'warn' | 'ok'> = { open: 'muted', in_progress: 'cyan', reviewing: 'warn', closed: 'ok' }
const NEXT: Record<WorkOrderStatus, { status: WorkOrderStatus; label: string; primary?: boolean }[]> = {
  open: [{ status: 'in_progress', label: '开始维修', primary: true }],
  in_progress: [{ status: 'reviewing', label: '提交复核', primary: true }],
  reviewing: [{ status: 'closed', label: '复核关闭', primary: true }, { status: 'in_progress', label: '退回维修' }],
  closed: []
}

export default function AfterSalesPage(): JSX.Element {
  const [tab, setTab] = useUrlEnumFilter<TabKey>(URL_KEYS.tab, TAB_VALUES, 'orders', 'tab')
  const equipment = useApiData<AfterSalesEquipment[]>(() => window.api.business.afterSales.equipmentList(), [])
  const orders = useApiData<AfterSalesWorkOrder[]>(() => window.api.business.afterSales.orders(), [])
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  const [equipmentDialog, setEquipmentDialog] = useState<{ open: boolean; item: AfterSalesEquipment | null }>({ open: false, item: null })
  const [orderDialog, setOrderDialog] = useState<{ open: boolean; item: AfterSalesWorkOrder | null }>({ open: false, item: null })
  const [transition, setTransition] = useState<{ item: AfterSalesWorkOrder; status: WorkOrderStatus; label: string } | null>(null)
  const [eventsFor, setEventsFor] = useState<AfterSalesWorkOrder | null>(null)
  const [events, setEvents] = useState<AfterSalesEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<{ kind: TabKey; id: string; title: string } | null>(null)
  const [equipmentFilterRaw, setEquipmentFilter] = useUrlStringFilter(URL_KEYS.equipment, 80)
  const [statusFilter, setStatusFilter] = useUrlEnumFilter<WorkOrderStatusFilter>(URL_KEYS.status, ORDER_STATUS_VALUES, 'all')
  const [keyword, setKeyword] = useUrlTextFilter(URL_KEYS.keyword)
  const [equipmentKeyword, setEquipmentKeyword] = useUrlTextFilter(URL_KEYS.equipmentKeyword)
  const [historyFor, setHistoryFor] = useState<AfterSalesEquipment | null>(null)
  const [busy, setBusy] = useState<'export' | 'print' | null>(null)
  // URL 里带的设备 id 不在当前设备列表里（手改地址或设备已归档）时回退全部设备
  const equipmentFilter = equipmentFilterRaw && equipment.data.some((item) => item.id === equipmentFilterRaw) ? equipmentFilterRaw : 'all'
  const [visibleStats, setVisibleStats] = useState<WorkOrderEventStats>(EMPTY_STATS)
  const [historyStats, setHistoryStats] = useState<WorkOrderEventStats>(EMPTY_STATS)

  // 统计由主进程聚合返回（事件口径不变），前端不再拉全量事件；筛选或工单变更后重新取
  useEffect(() => {
    let cancelled = false
    window.api.business.afterSales
      .stats({
        equipmentId: equipmentFilter === 'all' ? undefined : equipmentFilter,
        status: statusFilter,
        keyword: keyword.trim() || undefined
      })
      .then((res) => {
        if (!cancelled) setVisibleStats(res.ok ? res.data : EMPTY_STATS)
      })
      .catch(() => {
        if (!cancelled) setVisibleStats(EMPTY_STATS)
      })
    return () => {
      cancelled = true
    }
  }, [equipmentFilter, statusFilter, keyword, orders.data])

  const openHistory = async (item: AfterSalesEquipment): Promise<void> => {
    setHistoryFor(item)
    setHistoryStats(EMPTY_STATS)
    try {
      setHistoryStats(await unwrap(window.api.business.afterSales.stats({ equipmentId: item.id })))
    } catch (error) {
      toastError(error instanceof Error ? error.message : '读取设备统计失败')
    }
  }

  const scopedOrders = useMemo(
    () => (equipmentFilter === 'all' ? orders.data : orders.data.filter((order) => order.equipmentId === equipmentFilter)),
    [orders.data, equipmentFilter]
  )
  const searchedOrders = useMemo(() => filterWorkOrders(scopedOrders, { keyword }), [scopedOrders, keyword])
  const visibleOrders = useMemo(
    () => filterWorkOrders(searchedOrders, { status: statusFilter }),
    [searchedOrders, statusFilter]
  )
  const statusCount = (status: WorkOrderStatus): number => searchedOrders.filter((order) => order.status === status).length
  const hasOrderFilter = equipmentFilter !== 'all' || statusFilter !== 'all' || keyword.trim() !== ''
  const clearOrderFilters = (): void => {
    setEquipmentFilter('')
    setStatusFilter('all')
    setKeyword('')
  }
  const visibleEquipment = useMemo(() => filterEquipment(equipment.data, equipmentKeyword), [equipment.data, equipmentKeyword])
  // 两个 tab 的筛选互不串扰：工单 tab 传工单三条件，设备 tab 只传设备关键字（纯函数与 URL 契约测试共用）
  const exportFilter = buildAfterSalesExportFilter({ tab, equipmentId: equipmentFilter, status: statusFilter, keyword, equipmentKeyword })
  const filterActiveForExport = tab === 'orders' ? hasOrderFilter : equipmentKeyword.trim() !== ''
  const exportScopeText = filterActiveForExport
    ? tab === 'orders'
      ? `当前筛选 ${visibleOrders.length} 条工单及对应设备档案`
      : `当前筛选 ${visibleEquipment.length} 台设备档案及关联工单`
    : ''
  const historyOrders = useMemo(
    () => (historyFor ? orders.data.filter((order) => order.equipmentId === historyFor.id) : []),
    [orders.data, historyFor]
  )
  const orderCount = (equipmentId: string): number => orders.data.filter((order) => order.equipmentId === equipmentId).length

  const projectOptions = useMemo(
    () => [{ value: '', label: '暂不关联项目' }, ...projects.data.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))],
    [projects.data]
  )
  const equipmentOptions = useMemo(
    () => equipment.data.map((e) => ({ value: e.id, label: `${e.customerName} · ${e.serialNo || e.productCode || '未填编号'}` })),
    [equipment.data]
  )

  const openEvents = async (item: AfterSalesWorkOrder): Promise<void> => {
    setEventsFor(item)
    setEventsLoading(true)
    try {
      setEvents(await unwrap(window.api.business.afterSales.events(item.id)))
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
      const result = await unwrap(window.api.business.afterSales.exportExcel(exportFilter))
      if (result.canceled) return
      const scopeText = exportScopeText ? `（${exportScopeText}）` : ''
      toastSuccess(result.file ? `售后台账已导出${scopeText}：${result.file}` : `售后台账已导出${scopeText}`)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '导出失败')
    } finally {
      setBusy(null)
    }
  }

  const printLedger = async (): Promise<void> => {
    setBusy('print')
    try {
      const result = await unwrap(window.api.business.afterSales.print(exportFilter))
      if (result.printed) {
        toastSuccess(`售后台账已发送到打印机${exportScopeText ? `（${exportScopeText}）` : ''}`)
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
        eyebrow="AFTER SALES"
        title="售后服务"
        description="设备档案 → 服务工单 → 维修动作与备件 → 复核 → 客户回访。工单状态与回访日期只记录人工维护结果，不自动判定质量责任。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<Download size={14} />}
              disabled={busy !== null}
              title={filterActiveForExport ? `按当前筛选导出（${exportScopeText}）` : '导出全部设备档案与服务工单 Excel'}
              onClick={() => void exportExcel()}
            >
              {busy === 'export' ? '导出中…' : filterActiveForExport ? '导出当前筛选' : '导出 Excel'}
            </Button>
            <Button
              icon={<Printer size={14} />}
              disabled={busy !== null}
              title={filterActiveForExport ? `按当前筛选打印（${exportScopeText}）` : '打印全部设备档案与服务工单'}
              onClick={() => void printLedger()}
            >
              {busy === 'print' ? '准备打印…' : filterActiveForExport ? '打印当前筛选' : '打印台账'}
            </Button>
            <Button
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => (tab === 'equipment' ? setEquipmentDialog({ open: true, item: null }) : setOrderDialog({ open: true, item: null }))}
            >
              {tab === 'equipment' ? '新增设备档案' : '新建服务工单'}
            </Button>
          </div>
        }
      
    >

      <div className="tech-panel flex flex-wrap items-center gap-2 p-2.5" aria-label="售后服务概览">
        <div className="mr-1">
          <div className="section-label">SERVICE PULSE</div>
          <div className="mt-0.5 text-[12px] font-medium text-primary">售后态势</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="chip chip-warn">待处理 {orders.data.filter((item) => item.status === 'open').length}</span>
          <span className="chip chip-cyan">处理中 {orders.data.filter((item) => item.status === 'in_progress').length}</span>
          <span className="chip chip-info">复核中 {orders.data.filter((item) => item.status === 'reviewing').length}</span>
          <span className="chip chip-ok">已关闭 {orders.data.filter((item) => item.status === 'closed').length}</span>
          <span className="text-tertiary">设备档案 {equipment.data.length} 台 · 工单合计 {orders.data.length} 条</span>
        </div>
      </div>

      <Tabs<TabKey>
        ariaLabel="售后服务"
        value={tab}
        onChange={(next) => setTab(next)}
        items={[
          { value: 'orders', label: '服务工单', count: orders.data.length },
          { value: 'equipment', label: '设备档案', count: equipment.data.length }
        ]}
      />

      {tab === 'orders' ? (
        <>
          <Tabs<WorkOrderStatusFilter>
            ariaLabel="服务工单状态筛选"
            value={statusFilter}
            onChange={setStatusFilter}
            items={[
              { value: 'all', label: '全部', count: searchedOrders.length },
              { value: 'open', label: STATUS_LABEL.open, count: statusCount('open') },
              { value: 'in_progress', label: STATUS_LABEL.in_progress, count: statusCount('in_progress') },
              { value: 'reviewing', label: STATUS_LABEL.reviewing, count: statusCount('reviewing') },
              { value: 'closed', label: STATUS_LABEL.closed, count: statusCount('closed') }
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="input h-8 w-[240px] text-[12px]"
              value={equipmentFilter}
              onChange={(event) => setEquipmentFilter(event.target.value === 'all' ? '' : event.target.value)}
              aria-label="按设备筛选工单"
            >
              <option value="all">全部设备</option>
              {equipment.data.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.customerName} · {item.serialNo || item.productCode || '未填编号'}
                </option>
              ))}
            </select>
            <div className="relative min-w-[220px] max-w-[300px] flex-1">
              <input
                className="input h-8 pr-8 text-[12px]"
                placeholder="搜索标题 / 问题 / 备件 / 维修人"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                aria-label="搜索服务工单"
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
              工单 {visibleOrders.length} / {searchedOrders.length} / 全部 {orders.data.length}
            </span>
            <span
              className="text-[12px] text-slate-500"
              title={caliberText(visibleStats, '平均关闭天数')}
            >
              未关闭 {visibleStats.open} · 已关闭 {visibleStats.closed} · 平均关闭{' '}
              {visibleStats.avgCloseDays === null ? '—' : `${visibleStats.avgCloseDays} 天`}
            </span>
            {hasOrderFilter ? (
              <Button size="sm" variant="ghost" onClick={clearOrderFilters}>
                清空筛选
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      {tab === 'orders' ? (
        <SectionCard title="服务工单" description="口径：after_sales_work_orders 状态机与 after_sales_events 事件日志；回访到期且未关闭的工单会进入通知中心。">
          {orders.loading ? (
            <Skeleton className="h-[180px]" />
          ) : orders.error ? (
            <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-slate-500">
              <span>{orders.error}</span>
              <Button onClick={orders.reload}>重试</Button>
            </div>
          ) : visibleOrders.length === 0 ? (
            <EmptyState
              icon={Wrench}
              title={orders.data.length === 0 ? '还没有服务工单' : '当前筛选下没有工单'}
              description={
                orders.data.length === 0
                  ? equipment.data.length === 0
                    ? '请先到「设备档案」新增设备，再创建服务工单。'
                    : '点击「新建服务工单」，选择设备并填写故障问题与处理安排。'
                  : '换个状态标签、设备或关键字再看看，也可以清空筛选看全部。'
              }
              action={
                orders.data.length > 0 ? (
                  <Button size="sm" onClick={clearOrderFilters}>
                    清空筛选
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2">
              {visibleOrders.map((item) => (
                <div key={item.id} className="rounded-ctl border border-line bg-raised/60 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                        <span className="text-[14px] font-medium text-slate-800">{item.title}</span>
                        <span className="text-[12px] text-slate-500">{item.equipmentLabel}</span>
                        {item.technician ? <span className="text-[12px] text-slate-500">维修：{item.technician}</span> : null}
                      </div>
                      {item.issue ? <div className="mt-1.5 text-[12px] text-slate-600">问题：{item.issue}</div> : null}
                      {item.partsNote ? <div className="mt-1 text-[12px] text-slate-500">备件：{item.partsNote}</div> : null}
                      {item.resolution ? <div className="mt-1 text-[12px] text-slate-500">处理结果：{item.resolution}</div> : null}
                      {item.revisitDue ? (
                        <div className="mt-1 text-[12px] text-warn">
                          回访日期：{item.revisitDue}
                          {item.revisitNote ? ` · ${item.revisitNote}` : ''}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {NEXT[item.status].map((action) => (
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
                      <Button size="sm" onClick={() => setOrderDialog({ open: true, item })}>
                        编辑
                      </Button>
                      <IconButton icon={Trash2} label="删除工单" variant="danger" size="sm" onClick={() => setRemoveTarget({ kind: 'orders', id: item.id, title: item.title })} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      {tab === 'equipment' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] max-w-[300px] flex-1">
              <input
                className="input h-8 pr-8 text-[12px]"
                placeholder="搜索客户 / 项目 / 型号 / 出厂编号"
                value={equipmentKeyword}
                onChange={(event) => setEquipmentKeyword(event.target.value)}
                aria-label="搜索设备档案"
              />
              {equipmentKeyword ? (
                <button
                  type="button"
                  aria-label="清空设备搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[14px] text-slate-400 hover:text-slate-700"
                  onClick={() => setEquipmentKeyword('')}
                >
                  ×
                </button>
              ) : null}
            </div>
            <span className="text-[12px] text-slate-500">
              设备 {visibleEquipment.length} / 全部 {equipment.data.length}
            </span>
            {equipmentKeyword.trim() ? (
              <Button size="sm" variant="ghost" onClick={() => setEquipmentKeyword('')}>
                清空搜索
              </Button>
            ) : null}
          </div>
          <SectionCard title="设备档案" description="口径：after_sales_equipment 表；记录客户、关联项目、产品型号/编号与安装日期。删除设备会同时归档其下服务工单，可在「归档记录」恢复。">
          {equipment.loading ? (
            <Skeleton className="h-[160px]" />
          ) : equipment.error ? (
            <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-slate-500">
              <span>{equipment.error}</span>
              <Button onClick={equipment.reload}>重试</Button>
            </div>
          ) : equipment.data.length === 0 ? (
            <EmptyState title="还没有售后设备档案" description="新增设备档案后再创建服务工单。" />
          ) : visibleEquipment.length === 0 ? (
            <EmptyState
              icon={Wrench}
              title="当前搜索下没有设备档案"
              description="换个客户名、型号或出厂编号再搜，或者清空搜索看全部。"
              action={
                <Button size="sm" onClick={() => setEquipmentKeyword('')}>
                  清空搜索
                </Button>
              }
            />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[920px]">
                <thead>
                  <tr>
                    <th>客户</th>
                    <th>关联项目</th>
                    <th>产品型号</th>
                    <th>出厂编号</th>
                    <th className="w-[110px]">安装日期</th>
                    <th>备注</th>
                    <th className="w-[70px]">工单</th>
                    <th className="w-[150px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleEquipment.map((item) => (
                    <tr key={item.id}>
                      <td className="font-medium text-slate-800">{item.customerName}</td>
                      <td>{item.projectCode ? `${item.projectCode} ${item.projectName ?? ''}` : '—'}</td>
                      <td>{item.productCode || '—'}</td>
                      <td className="mono">{item.serialNo || '—'}</td>
                      <td className="num">{item.installedAt || '—'}</td>
                      <td className="text-slate-500">{item.note || '—'}</td>
                      <td className="num">{orderCount(item.id)}</td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button size="sm" onClick={() => void openHistory(item)}>
                            历史
                          </Button>
                          <Button size="sm" onClick={() => setEquipmentDialog({ open: true, item })}>
                            编辑
                          </Button>
                          <IconButton icon={Trash2} label="删除设备档案" variant="danger" size="sm" onClick={() => setRemoveTarget({ kind: 'equipment', id: item.id, title: item.customerName })} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </SectionCard>
        </>
      ) : null}

      <CrudDialog
        open={equipmentDialog.open}
        title={equipmentDialog.item ? '编辑设备档案' : '新增售后设备档案'}
        initial={{
          customerName: equipmentDialog.item?.customerName ?? '',
          projectId: equipmentDialog.item?.projectId ?? '',
          productCode: equipmentDialog.item?.productCode ?? '',
          serialNo: equipmentDialog.item?.serialNo ?? '',
          installedAt: equipmentDialog.item?.installedAt ?? '',
          note: equipmentDialog.item?.note ?? ''
        }}
        fields={[
          { name: 'customerName', label: '客户名称', required: true },
          { name: 'projectId', label: '关联项目', type: 'select', options: projectOptions },
          { name: 'productCode', label: '产品型号 / 编号' },
          { name: 'serialNo', label: '出厂编号' },
          { name: 'installedAt', label: '安装日期', type: 'date' },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setEquipmentDialog({ open: false, item: null })}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.afterSales.saveEquipment({
              id: equipmentDialog.item?.id,
              customerName: values.customerName,
              projectId: optionalText(values.projectId),
              productCode: optionalText(values.productCode),
              serialNo: optionalText(values.serialNo),
              installedAt: optionalText(values.installedAt),
              note: optionalText(values.note)
            })
          )
          toastSuccess('设备档案已保存')
          equipment.reload()
        }}
      />

      <CrudDialog
        open={orderDialog.open}
        title={orderDialog.item ? '编辑服务工单' : '新建服务工单'}
        initial={{
          equipmentId: orderDialog.item?.equipmentId ?? '',
          title: orderDialog.item?.title ?? '',
          issue: orderDialog.item?.issue ?? '',
          status: orderDialog.item?.status ?? 'open',
          technician: orderDialog.item?.technician ?? '',
          partsNote: orderDialog.item?.partsNote ?? '',
          resolution: orderDialog.item?.resolution ?? '',
          scheduledDate: orderDialog.item?.scheduledDate ?? '',
          revisitDue: orderDialog.item?.revisitDue ?? '',
          revisitNote: orderDialog.item?.revisitNote ?? ''
        }}
        fields={[
          { name: 'equipmentId', label: '设备', type: 'select', required: true, wide: true, options: [{ value: '', label: '请选择设备' }, ...equipmentOptions] },
          { name: 'title', label: '工单标题', required: true },
          { name: 'technician', label: '维修人员' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))
          },
          { name: 'scheduledDate', label: '计划上门日期', type: 'date' },
          { name: 'issue', label: '故障 / 服务问题', type: 'textarea' },
          { name: 'partsNote', label: '维修动作 / 备件', type: 'textarea' },
          { name: 'resolution', label: '处理结果', type: 'textarea' },
          { name: 'revisitDue', label: '回访日期', type: 'date' },
          { name: 'revisitNote', label: '回访记录', type: 'textarea' }
        ]}
        onClose={() => setOrderDialog({ open: false, item: null })}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.afterSales.saveOrder({
              id: orderDialog.item?.id,
              equipmentId: values.equipmentId,
              title: values.title,
              issue: optionalText(values.issue),
              status: values.status as WorkOrderStatus,
              technician: optionalText(values.technician),
              partsNote: optionalText(values.partsNote),
              resolution: optionalText(values.resolution),
              scheduledDate: optionalText(values.scheduledDate),
              revisitDue: optionalText(values.revisitDue),
              revisitNote: optionalText(values.revisitNote)
            })
          )
          toastSuccess('工单已保存')
          orders.reload()
        }}
      />

      <CrudDialog
        open={Boolean(transition)}
        title={transition ? `${transition.label}：${transition.item.title}` : ''}
        initial={{ note: '' }}
        fields={[{ name: 'note', label: '处理说明（可留空）', type: 'textarea', wide: true }]}
        onClose={() => setTransition(null)}
        onSubmit={async (values) => {
          if (!transition) return
          await unwrap(window.api.business.afterSales.setOrderStatus(transition.item.id, transition.status, optionalText(values.note)))
          toastSuccess(`已${transition.label}`)
          orders.reload()
        }}
      />

      <Dialog
        open={Boolean(eventsFor)}
        title={`工单事件${eventsFor ? ` · ${eventsFor.title}` : ''}`}
        width={540}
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

      <Dialog
        open={Boolean(historyFor)}
        title={`设备历史${historyFor ? ` · ${historyFor.customerName}` : ''}`}
        description="按建单时间倒序，含该设备全部服务工单"
        width={640}
        onClose={() => setHistoryFor(null)}
        footer={<Button onClick={() => setHistoryFor(null)}>关闭</Button>}
      >
        <div className="mb-3 grid grid-cols-3 gap-2">
          <div className="rounded-ctl border border-line bg-raised/60 px-3 py-2">
            <div className="text-[11px] text-slate-500">工单总数</div>
            <div className="num text-[18px] font-semibold text-slate-800">{historyStats.total}</div>
          </div>
          <div className="rounded-ctl border border-line bg-raised/60 px-3 py-2">
            <div className="text-[11px] text-slate-500">未关闭</div>
            <div className="num text-[18px] font-semibold text-slate-800">{historyStats.open}</div>
          </div>
          <div className="rounded-ctl border border-line bg-raised/60 px-3 py-2">
            <div className="text-[11px] text-slate-500">平均处理</div>
            <div className="num text-[18px] font-semibold text-slate-800">
              {historyStats.avgCloseDays === null ? '—' : `${historyStats.avgCloseDays} 天`}
            </div>
          </div>
        </div>
        {historyOrders.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-slate-500">该设备还没有服务工单</div>
        ) : (
          <ol className="space-y-2">
            {[...historyOrders]
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((order) => (
                <li key={order.id} className="rounded-ctl border border-line bg-raised/60 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge tone={STATUS_TONE[order.status]}>{STATUS_LABEL[order.status]}</Badge>
                      <span className="truncate text-[13px] font-medium text-slate-800">{order.title}</span>
                    </div>
                    <span className="num text-[11px] text-slate-400">建单 {formatDateTime(order.createdAt)}</span>
                  </div>
                  {order.issue ? <div className="mt-1 text-[12px] text-slate-600">问题：{order.issue}</div> : null}
                  {order.technician ? <div className="mt-0.5 text-[12px] text-slate-500">维修：{order.technician}</div> : null}
                  {order.resolution ? <div className="mt-0.5 text-[12px] text-slate-500">结果：{order.resolution}</div> : null}
                  {order.revisitDue ? (
                    <div className="mt-0.5 text-[12px] text-warn">
                      回访：{order.revisitDue}
                      {order.revisitNote ? ` · ${order.revisitNote}` : ''}
                    </div>
                  ) : null}
                </li>
              ))}
          </ol>
        )}
        <div className="mt-3 text-[11px] text-slate-500">{caliberText(historyStats, '平均处理天数')}。</div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="删除记录"
        impact={<span>将删除「{removeTarget?.title}」{removeTarget?.kind === 'equipment' ? '及其下所有服务工单' : ''}。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            if (removeTarget.kind === 'equipment') await unwrap(window.api.business.afterSales.removeEquipment(removeTarget.id))
            else await unwrap(window.api.business.afterSales.removeOrder(removeTarget.id))
            toastSuccess('已归档，可在「归档记录」里恢复')
            setRemoveTarget(null)
            equipment.reload()
            orders.reload()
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