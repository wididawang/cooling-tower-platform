/**
 * 售后与质量台账的打印 HTML：纯字符串拼接，不依赖 Electron，可直接单测。
 * 版式按 A4 横向，纸面白底黑字，表头深蓝底白字。
 */
import { QUALITY_STATUS_LABEL, WORK_ORDER_STATUS_LABEL } from './ledgerLabels'
import { summarizeWorkOrdersByEvents, type EntityEventLike } from './workOrderStats'

export interface EquipmentPrintRow {
  customerName: string
  projectCode: string | null
  projectName: string | null
  productCode: string | null
  serialNo: string | null
  installedAt: string | null
  note: string | null
}

export interface WorkOrderPrintRow {
  id: string
  equipmentLabel: string
  title: string
  status: string
  technician: string | null
  issue: string | null
  partsNote: string | null
  resolution: string | null
  scheduledDate: string | null
  revisitDue: string | null
  createdAt: string
  updatedAt: string
}

export interface QualityPrintRow {
  projectCode: string | null
  projectName: string | null
  title: string
  status: string
  plannedDate: string | null
  standardNote: string | null
  measuredValue: string | null
  resultNote: string | null
  updatedAt: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function formatLedgerTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const dash = (value: string | null | undefined): string => (value && value.trim() ? value : '—')

function table(headers: string[], rows: string[][]): string {
  const head = headers.map((item) => `<th>${escapeHtml(item)}</th>`).join('')
  const body =
    rows.length === 0
      ? `<tr><td class="empty" colspan="${headers.length}">暂无记录</td></tr>`
      : rows.map((cells) => `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

const PRINT_STYLE = `
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Microsoft YaHei UI", "Microsoft YaHei", "SimSun", sans-serif; color: #111; font-size: 10pt; }
  h1 { margin: 0 0 4px; font-size: 16pt; }
  .meta { margin: 0 0 10px; color: #444; font-size: 9pt; }
  h2 { margin: 14px 0 6px; padding-left: 6px; border-left: 3px solid #1d4e89; font-size: 11pt; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { padding: 3px 4px; border: 0.5pt solid #9aa5b1; text-align: center; vertical-align: middle; word-break: break-all; }
  th { background: #1d4e89; color: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  .empty { color: #777; }
`

function page(title: string, meta: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>${PRINT_STYLE}</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(meta)}</p>
${body}
</body>
</html>`
}

/** 售后台账：设备档案 + 服务工单；传入 filterNote 时在页眉标注筛选条件；平均关闭天数按首次关闭事件计算 */
export function buildAfterSalesPrintHtml(input: {
  equipment: EquipmentPrintRow[]
  orders: WorkOrderPrintRow[]
  generatedAt: string
  filterNote?: string
  events?: EntityEventLike[]
}): string {
  const { equipment, orders, generatedAt, filterNote, events = [] } = input
  const openCount = orders.filter((order) => order.status !== 'closed').length
  const stats = summarizeWorkOrdersByEvents(orders, events)
  const avgText = stats.avgCloseDays === null ? '—' : `${stats.avgCloseDays} 天${stats.estimatedSamples > 0 ? '（含估算）' : ''}`
  const equipmentTable = table(
    ['客户', '关联项目', '产品型号', '出厂编号', '安装日期', '备注'],
    equipment.map((item) => [
      item.customerName,
      item.projectCode ? `${item.projectCode} ${item.projectName ?? ''}`.trim() : '—',
      dash(item.productCode),
      dash(item.serialNo),
      dash(item.installedAt),
      dash(item.note)
    ])
  )
  const orderTable = table(
    ['设备', '工单标题', '状态', '维修人员', '计划上门', '回访日期', '问题', '备件', '处理结果', '最近更新'],
    orders.map((item) => [
      item.equipmentLabel,
      item.title,
      WORK_ORDER_STATUS_LABEL[item.status] ?? item.status,
      dash(item.technician),
      dash(item.scheduledDate),
      dash(item.revisitDue),
      dash(item.issue),
      dash(item.partsNote),
      dash(item.resolution),
      formatLedgerTime(item.updatedAt)
    ])
  )
  const meta = `生成时间：${generatedAt} · 设备 ${equipment.length} 台 · 工单 ${orders.length} 条（未关闭 ${openCount} 条）· 平均关闭 ${avgText}${filterNote ? ` · 筛选：${filterNote}` : ''}`
  return page(
    '售后服务台账',
    meta,
    `<h2>设备档案（${equipment.length} 台）</h2>${equipmentTable}<h2>服务工单（${orders.length} 条，未关闭 ${openCount} 条）</h2>${orderTable}`
  )
}

/** 质量检验台账：按当前检验记录打印；传入 filterNote 时在页眉标注筛选条件 */
export function buildQualityPrintHtml(input: { records: QualityPrintRow[]; generatedAt: string; filterNote?: string }): string {
  const { records, generatedAt, filterNote } = input
  const openCount = records.filter((item) => item.status !== 'closed').length
  const failedCount = records.filter((item) => item.status === 'failed').length
  const closedCount = records.filter((item) => item.status === 'closed').length
  const recordTable = table(
    ['项目', '检验项目', '状态', '计划日期', '检验依据', '实测值', '结果说明', '更新时间'],
    records.map((item) => [
      item.projectCode ? `${item.projectCode} ${item.projectName ?? ''}`.trim() : '—',
      item.title,
      QUALITY_STATUS_LABEL[item.status] ?? item.status,
      dash(item.plannedDate),
      dash(item.standardNote),
      dash(item.measuredValue),
      dash(item.resultNote),
      formatLedgerTime(item.updatedAt)
    ])
  )
  const meta = `生成时间：${generatedAt} · 检验记录 ${records.length} 条（未关闭 ${openCount} 条，不合格 ${failedCount} 条，已关闭 ${closedCount} 条）${filterNote ? ` · 筛选：${filterNote}` : ''}`
  return page('质量检验台账', meta, `<h2>检验记录（${records.length} 条）</h2>${recordTable}`)
}