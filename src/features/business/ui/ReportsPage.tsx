import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, FileSpreadsheet, ListTree, RefreshCw } from 'lucide-react'
import type { AfterSalesEquipment, AfterSalesWorkOrder, QualityInspection, ReportDetailKind, ReportMetric, ReportSummary } from '@shared/types'
import { QUALITY_STATUS_LABEL, WORK_ORDER_STATUS_LABEL } from '@shared/ledgerLabels'
import { Badge, Button, Card, DataTable, Dialog, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { SectionCard } from './BusinessUi'
import type { ReportDataQuality } from '@features/business/main/dataQualityRepo'
import { useApiData, unwrap } from './useApiData'

type DetailKind = ReportDetailKind
type DetailRow = QualityInspection | AfterSalesWorkOrder | AfterSalesEquipment

const DETAIL_TITLES: Record<string, { title: string; caliber: string }> = {
  'quality:total': { title: '检验总数', caliber: '期间内全部质量检验记录' },
  'quality:open': { title: '未关闭检验', caliber: '状态为计划/进行/整改/复验（不合格单列）' },
  'quality:failed': { title: '不合格检验', caliber: '状态为不合格的检验记录' },
  'quality:closed': { title: '已关闭检验', caliber: '状态为已关闭的检验记录' },
  'quality': { title: '质量检验明细（全部）', caliber: '期间内全部质量检验记录' },
  'workorder:open': { title: '未完成工单', caliber: '状态不是已关闭的售后工单' },
  'workorder:revisitDue': { title: '回访到期（回访日期≤今天）', caliber: '未关闭且回访日期不晚于今天' },
  'workorder': { title: '售后工单明细（全部）', caliber: '期间内全部售后工单' },
  'equipment:equipment': { title: '设备档案', caliber: '期间内创建的未归档售后设备档案' }
}

function detailMeta(kind: DetailKind, metric?: ReportMetric): { title: string; caliber: string } {
  return DETAIL_TITLES[metric ? `${kind}:${metric}` : kind] ?? { title: '明细', caliber: '与报表同口径' }
}

const PROJECT_STATUS_TONE: Record<string, 'cyan' | 'blue' | 'ok' | 'warn' | 'muted'> = {
  设计中: 'cyan',
  切割中: 'warn',
  组装中: 'blue',
  已交付: 'ok',
  已暂停: 'muted'
}

export default function ReportsPage(): JSX.Element {
  const navigate = useNavigate()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const filter = { from: from || null, to: to || null }
  const summary = useApiData<ReportSummary | null>(() => window.api.business.reports.summary(filter), null, [from, to])
  const quality = useApiData<ReportDataQuality | null>(() => window.api.business.reports.dataQuality(), null, [])
  const [detail, setDetail] = useState<{ kind: DetailKind; metric?: ReportMetric } | null>(null)
  const [detailNow, setDetailNow] = useState<string | undefined>(undefined)
  const [detailRows, setDetailRows] = useState<DetailRow[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const rangeText = `${from || '不限'} ~ ${to || '不限'}`

  const openDetail = async (kind: DetailKind, metric?: ReportMetric, fixedNow?: string): Promise<void> => {
    setDetail({ kind, metric })
    setDetailRows([])
    setDetailError(null)
    setDetailLoading(true)
    try {
      const now = fixedNow ?? summary.data?.generatedAt
      setDetailNow(now)
      const rows = await unwrap(window.api.business.reports.detail({ kind, metric, from: filter.from, to: filter.to, now }))
      setDetailRows(rows)
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : '读取明细失败')
    } finally {
      setDetailLoading(false)
    }
  }

  const exportDetail = async (kind: DetailKind, metric?: ReportMetric, fixedNow?: string): Promise<void> => {
    if (kind === 'equipment') return
    try {
      const payload = { ...filter, kind, metric, ...(fixedNow ? { now: fixedNow } : {}) }
      const result = await unwrap(window.api.business.reports.exportExcel(payload))
      if (result.canceled) return
      toastSuccess(result.file ? `明细已导出：${result.file}` : '明细已导出')
    } catch (err) {
      toastError(err instanceof Error ? err.message : '导出失败')
    }
  }

  const preset = (kind: 'all' | 'month' | 'year'): void => {
    if (kind === 'all') {
      setFrom('')
      setTo('')
      return
    }
    const now = new Date()
    const y = now.getFullYear()
    const m = String(now.getMonth() + 1).padStart(2, '0')
    const d = String(now.getDate()).padStart(2, '0')
    if (kind === 'month') {
      setFrom(`${y}-${m}-01`)
      setTo(`${y}-${m}-${d}`)
    } else {
      setFrom(`${y}-01-01`)
      setTo(`${y}-${m}-${d}`)
    }
  }

  const exportExcel = async (): Promise<void> => {
    try {
      const result = await unwrap(window.api.business.reports.exportExcel(filter))
      if (result.canceled) return
      toastSuccess(result.file ? `报表已导出：${result.file}` : '报表已导出')
      summary.reload()
    } catch (err) {
      toastError(err instanceof Error ? err.message : '导出失败')
    }
  }

  const data = summary.data

  return (
<PageTemplate
      variant="list"
        eyebrow="REPORT CENTER"
        title="报表中心"
        description="按当前期间读取本机数据库真实数据，口径写在每个区块和导出工作簿的「口径说明」页；支持导出 Excel，不推算成本、不做无口径排名。"
        actions={
          <>
            <Button icon={<RefreshCw size={14} />} onClick={summary.reload}>
              刷新
            </Button>
            <Button variant="primary" icon={<Download size={14} />} onClick={() => void exportExcel()}>
              导出 Excel
            </Button>
          </>
        }
      
    >

      {summary.loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((item) => (
            <Skeleton key={item} className="h-[150px]" />
          ))}
        </div>
      ) : summary.error ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <Badge tone="danger">读取失败</Badge>
          <div className="text-[13px] text-slate-500">{summary.error}</div>
          <Button onClick={summary.reload}>重试</Button>
        </Card>
      ) : !data ? (
        <Card>
          <EmptyState icon={FileSpreadsheet} title="暂无报表数据" description="读取完成后这里会展示经营与业务闭环的实时汇总。" />
        </Card>
      ) : (
        <>
          <SectionCard title="统计期间" description="按记录创建时间（项目、采购、质量、售后、任务、需求、供应商）筛选；里程碑按计划日期；库存安全、预留与盘点为当前快照口径。质量与售后的每张卡片都可点开查看构成明细（条数与卡片数字一致），并可导出该区间明细。">
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-[12px] text-slate-500">
                开始日期
                <input type="date" className="input mt-1 block h-8" value={from} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label className="text-[12px] text-slate-500">
                结束日期
                <input type="date" className="input mt-1 block h-8" value={to} onChange={(event) => setTo(event.target.value)} />
              </label>
              <Button size="sm" onClick={() => preset('month')}>本月</Button>
              <Button size="sm" onClick={() => preset('year')}>本年</Button>
              <Button size="sm" onClick={() => preset('all')}>全部</Button>
              <span className="ml-auto text-[12px] text-slate-500">
                当前：{from || '不限'} ~ {to || '不限'} · 统计时间 <span className="num">{formatDateTime(data.generatedAt)}</span>
              </span>
            </div>
          </SectionCard>

          <SectionCard title="快速下钻" description="从汇总数字直接跳到对应业务明细页核对原始记录。">
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => navigate('/projects')}>项目台账</Button>
              <Button size="sm" onClick={() => navigate('/tasks')}>任务中心</Button>
              <Button size="sm" onClick={() => navigate('/suppliers?tab=tracking')}>采购跟踪</Button>
              <Button size="sm" onClick={() => navigate('/inventory-safety')}>库存安全与预留</Button>
              <Button size="sm" onClick={() => navigate('/quality')}>质量检验</Button>
              <Button size="sm" onClick={() => navigate('/aftersales')}>售后工单</Button>
              <Button size="sm" onClick={() => navigate('/milestones')}>里程碑</Button>
              <Button size="sm" onClick={() => navigate('/requirements')}>客户需求</Button>
              <Button size="sm" onClick={() => navigate('/models')}>型号主数据</Button>
            </div>
          </SectionCard>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Card padded>
              <div className="text-[12px] text-slate-500">项目总数</div>
              <div className="num mt-2 text-[30px] font-semibold text-slate-900">{data.projects.total}</div>
              <button type="button" className="mt-1 text-[11px] text-brand hover:underline" onClick={() => navigate('/projects')}>查看项目 →</button>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.projects.byStatus.length === 0 ? <Badge tone="muted">暂无项目</Badge> : null}
                {data.projects.byStatus.map((row) => (
                  <Badge key={row.status} tone={PROJECT_STATUS_TONE[row.status] ?? 'muted'}>
                    {row.status} {row.count}
                  </Badge>
                ))}
              </div>
            </Card>
            <Card padded>
              <div className="text-[12px] text-slate-500">任务</div>
              <div className="num mt-2 text-[30px] font-semibold text-slate-900">{data.tasks.open}</div>
              <button type="button" className="mt-1 text-[11px] text-brand hover:underline" onClick={() => navigate('/tasks')}>查看任务 →</button>
              <div className="mt-2 text-[12px] text-slate-500">
                未完成 · 逾期 <span className="num text-[#ff9aa5]">{data.tasks.overdue}</span> · 已完成 <span className="num">{data.tasks.done}</span>
              </div>
            </Card>
            <Card padded>
              <div className="text-[12px] text-slate-500">采购跟踪</div>
              <div className="num mt-2 text-[30px] font-semibold text-slate-900">{data.purchase.trackingTotal}</div>
              <button type="button" className="mt-1 text-[11px] text-brand hover:underline" onClick={() => navigate('/suppliers?tab=tracking')}>查看采购跟踪 →</button>
              <div className="mt-2 text-[12px] text-slate-500">
                未到货 {data.purchase.trackingPending} · 已到货 {data.purchase.trackingReceived} · 采购单 {data.purchase.total}
              </div>
            </Card>
            <Card padded>
              <div className="text-[12px] text-slate-500">低库存项</div>
              <div className="num mt-2 text-[30px] font-semibold text-slate-900">{data.inventory.lowStockCount}</div>
              <button type="button" className="mt-1 text-[11px] text-brand hover:underline" onClick={() => navigate('/inventory-safety')}>查看库存安全 →</button>
              <div className="mt-2 text-[12px] text-slate-500">
                库存材料 {data.inventory.itemCount} · 生效预留 {data.inventory.reservedActive} · 盘点 {data.inventory.stocktakeCount}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <SectionCard title="质量管理汇总" description="口径：检验记录按创建时间 created_at 落在期间内统计；未关闭 = 计划/进行/整改/复验，与台账导出同一口径。点击任一卡片查看构成明细，条数与卡片数字一致。">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { metric: 'total' as ReportMetric, label: '检验总数', value: data.quality.total },
                  { metric: 'open' as ReportMetric, label: '未关闭', value: data.quality.openCount },
                  { metric: 'failed' as ReportMetric, label: '不合格', value: data.quality.failedCount },
                  { metric: 'closed' as ReportMetric, label: '已关闭', value: data.quality.closedCount }
                ].map((item) => (
                  <button
                    key={item.metric}
                    type="button"
                    title={`查看${item.label}明细`}
                    className="rounded-ctl border border-line bg-raised/60 p-3 text-left transition hover:border-brand/70 hover:bg-raised"
                    onClick={() => void openDetail('quality', item.metric)}
                  >
                    <div className="text-[11px] text-slate-500">{item.label}</div>
                    <div className="num mt-1 text-[22px] font-semibold text-slate-900">{item.value}</div>
                    <div className="mt-1 text-[11px] text-brand">查看明细 →</div>
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => navigate('/quality')}>
                  查看质量管理
                </Button>
                <Button size="sm" icon={<ListTree size={14} />} onClick={() => void openDetail('quality')}>
                  全部明细
                </Button>
                <Button size="sm" icon={<Download size={14} />} onClick={() => void exportDetail('quality')}>
                  导出该区间明细
                </Button>
              </div>
            </SectionCard>

            <SectionCard title="售后服务汇总" description="口径：工单按创建时间 created_at 落在期间内统计；非关闭工单计入未完成；回访日期不晚于今天计入回访到期，与台账导出一致。点击任一卡片查看构成明细，条数与卡片数字一致。">
              <div className="grid grid-cols-3 gap-3">
                {[
                  { kind: 'equipment' as DetailKind, metric: 'equipment' as ReportMetric, label: '设备档案', value: data.afterSales.equipmentCount },
                  { kind: 'workorder' as DetailKind, metric: 'open' as ReportMetric, label: '未完成工单', value: data.afterSales.openOrders },
                  { kind: 'workorder' as DetailKind, metric: 'revisitDue' as ReportMetric, label: '回访到期', value: data.afterSales.revisitDue }
                ].map((item) => (
                  <button
                    key={`${item.kind}:${item.metric}`}
                    type="button"
                    title={`查看${item.label}明细`}
                    className="rounded-ctl border border-line bg-raised/60 p-3 text-left transition hover:border-brand/70 hover:bg-raised"
                    onClick={() => void openDetail(item.kind, item.metric)}
                  >
                    <div className="text-[11px] text-slate-500">{item.label}</div>
                    <div className="num mt-1 text-[22px] font-semibold text-slate-900">{item.value}</div>
                    <div className="mt-1 text-[11px] text-brand">查看明细 →</div>
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => navigate('/aftersales')}>
                  查看售后服务
                </Button>
                <Button size="sm" icon={<ListTree size={14} />} onClick={() => void openDetail('workorder')}>
                  全部明细
                </Button>
                <Button size="sm" icon={<Download size={14} />} onClick={() => void exportDetail('workorder')}>
                  导出该区间明细
                </Button>
              </div>
            </SectionCard>

            <SectionCard title="项目里程碑与需求" description="口径：里程碑与客户需求来自各自业务表；状态由人工维护。">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: '里程碑', value: data.milestones.total },
                  { label: '已完成', value: data.milestones.done },
                  { label: '受阻', value: data.milestones.blocked },
                  { label: '需求待确认', value: data.requirements.pending }
                ].map((item) => (
                  <div key={item.label} className="rounded-ctl border border-line bg-raised/60 p-3">
                    <div className="text-[11px] text-slate-500">{item.label}</div>
                    <div className="num mt-1 text-[22px] font-semibold text-slate-900">{item.value}</div>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[12px] text-slate-500">
                客户需求共 {data.requirements.total} 条，已确认 {data.requirements.confirmed} 条。
              </div>
            </SectionCard>

            <SectionCard title="供应商与报价" description="口径：供应商档案、报价条数与采购跟踪条数直接计数，不做价格排名。">
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: '供应商', value: data.suppliers.total },
                  { label: '报价记录', value: data.suppliers.quotes },
                  { label: '采购跟踪', value: data.suppliers.trackings }
                ].map((item) => (
                  <div key={item.label} className="rounded-ctl border border-line bg-raised/60 p-3">
                    <div className="text-[11px] text-slate-500">{item.label}</div>
                    <div className="num mt-1 text-[22px] font-semibold text-slate-900">{item.value}</div>
                  </div>
                ))}
              </div>
              <Button className="mt-3" size="sm" onClick={() => navigate('/suppliers')}>
                查看供应商与采购
              </Button>
            </SectionCard>
          </div>

          <SectionCard title="数据质量清单（只读检查，不自动改数）" description="扫描孤立型号外键、未关联标准型号、采购单缺项目、资料路径/文件失效、库存台账与流水不一致、未关闭异常单。需人工到对应模块处理。">
            {quality.loading ? (
              <div className="text-[12px] text-slate-400">检查中…</div>
            ) : quality.error || !quality.data ? (
              <div className="text-[12px] text-slate-400">{quality.error || '暂无质量检查数据'}</div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[12px]">
                  <Badge tone={quality.data.totalIssues > 0 ? 'warn' : 'ok'}>问题合计 {quality.data.totalIssues}</Badge>
                  <span className="text-slate-400">生成时间 {formatDateTime(quality.data.generatedAt)}</span>
                  <Button size="sm" variant="ghost" onClick={() => quality.reload()}>
                    重新检查
                  </Button>
                </div>
                <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                  {quality.data.issues.map((issue) => (
                    <div key={issue.key} className="rounded-ctl border border-line bg-raised/40 px-2.5 py-1.5 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-700">{issue.label}</span>
                        <Badge tone={issue.count > 0 ? issue.severity : 'muted'}>{issue.count}</Badge>
                      </div>
                      {issue.samples.length > 0 ? <div className="mt-1 truncate text-[11px] text-slate-400">{issue.samples.join('；')}</div> : null}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </SectionCard>

          <SectionCard title="导出内容说明" description="导出的 Excel 包含以下工作表，数据与界面所见口径一致：">
            <div className="flex flex-wrap gap-1.5">
              {['口径说明', '项目状态', '采购跟踪', '库存安全与预留', '库存预留明细', '库存盘点', '质量检验', '售后工单', '里程碑与交付', '客户需求', '供应商与报价', '报价明细', '齐套情况'].map((name) => (
                <Badge key={name} tone="cyan">
                  {name}
                </Badge>
              ))}
            </div>
          </SectionCard>
        </>
      )}

      <Dialog
        open={detail !== null}
        title={detail ? detailMeta(detail.kind, detail.metric).title : ''}
        description={
          detail
            ? `口径：${detailMeta(detail.kind, detail.metric).caliber}；期间：${rangeText}（起止含当天），与报表指标同口径，共 ${detailRows.length} 条${
                detailNow ? `；统计时间：${formatDateTime(detailNow)}` : ''
              }`
            : ''
        }
        width={880}
        onClose={() => setDetail(null)}
        footer={
          <>
            <Button size="sm" onClick={() => setDetail(null)}>
              关闭
            </Button>
            {detail && detail.kind !== 'equipment' ? (
              <Button
                size="sm"
                variant="primary"
                icon={<Download size={14} />}
                onClick={() => void exportDetail(detail.kind, detail.metric, detailNow)}
              >
                {detail.metric ? '导出当前明细' : '导出该区间明细'}
              </Button>
            ) : null}
          </>
        }
      >
        <DataTable
          loading={detailLoading}
          error={detailError}
          empty={!detailLoading && detailRows.length === 0}
          emptyTitle="该期间没有记录"
          emptyDescription="调整开始/结束日期后再看，起止日期都含当天。"
          onRetry={detail ? () => void openDetail(detail.kind, detail.metric, detailNow) : undefined}
        >
          <table className="data-table w-full min-w-[760px]">
            <thead>
              {detail?.kind === 'quality' ? (
                <tr>
                  <th>检验项目</th>
                  <th>关联项目</th>
                  <th className="w-[90px]">状态</th>
                  <th className="w-[150px]">创建时间</th>
                </tr>
              ) : detail?.kind === 'equipment' ? (
                <tr>
                  <th>客户</th>
                  <th>关联项目</th>
                  <th>产品型号</th>
                  <th>出厂编号</th>
                  <th className="w-[110px]">安装日期</th>
                  <th className="w-[150px]">创建时间</th>
                </tr>
              ) : (
                <tr>
                  <th>工单</th>
                  <th>设备</th>
                  <th className="w-[90px]">状态</th>
                  <th className="w-[150px]">创建时间</th>
                </tr>
              )}
            </thead>
            <tbody>
              {detail?.kind === 'quality'
                ? (detailRows as QualityInspection[]).map((row) => (
                    <tr key={row.id}>
                      <td className="font-medium text-slate-800">{row.title}</td>
                      <td>{row.projectCode ? `${row.projectCode} ${row.projectName ?? ''}` : '—'}</td>
                      <td>{QUALITY_STATUS_LABEL[row.status] ?? row.status}</td>
                      <td className="num">{formatDateTime(row.createdAt)}</td>
                    </tr>
                  ))
                : detail?.kind === 'equipment'
                  ? (detailRows as AfterSalesEquipment[]).map((row) => (
                      <tr key={row.id}>
                        <td className="font-medium text-slate-800">{row.customerName}</td>
                        <td>{row.projectCode ? `${row.projectCode} ${row.projectName ?? ''}` : '—'}</td>
                        <td>{row.productCode || '—'}</td>
                        <td className="mono">{row.serialNo || '—'}</td>
                        <td className="num">{row.installedAt || '—'}</td>
                        <td className="num">{formatDateTime(row.createdAt)}</td>
                      </tr>
                    ))
                  : (detailRows as AfterSalesWorkOrder[]).map((row) => (
                      <tr key={row.id}>
                        <td className="font-medium text-slate-800">{row.title}</td>
                        <td>{row.equipmentLabel}</td>
                        <td>{WORK_ORDER_STATUS_LABEL[row.status] ?? row.status}</td>
                        <td className="num">{formatDateTime(row.createdAt)}</td>
                      </tr>
                    ))}
            </tbody>
          </table>
        </DataTable>
      </Dialog>
    </PageTemplate>
  )
}