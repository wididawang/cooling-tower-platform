import type { ProjectStatus, PurchaseStatus } from '@shared/types'

/** 界面展示用：时间统一 `YYYY-MM-DD HH:mm`，大小统一带单位 */
export function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** 项目状态配色：仪表盘和项目台账共用一套，别两处各改一半 */
export const PROJECT_STATUS_BADGE: Record<ProjectStatus, string> = {
  设计中: 'border border-brand/30 bg-brand/10 text-brand',
  切割中: 'border border-warning/35 bg-warning/10 text-warning',
  组装中: 'border border-info/35 bg-info/10 text-info',
  已交付: 'border border-line bg-surface2 text-secondary',
  已暂停: 'border border-critical/35 bg-critical/10 text-critical'
}

/** 采购三态的文案 + 配色：采购页和仪表盘共用，别两处各写一套 */
export const PURCHASE_STATUS_BADGE: Record<PurchaseStatus, { label: string; className: string }> = {
  draft: { label: '草稿', className: 'border border-brand/30 bg-brand/10 text-brand' },
  confirmed: { label: '已确认', className: 'border border-success/35 bg-success/10 text-success' },
  history: { label: '历史订单', className: 'border border-line bg-surface2 text-tertiary' }
}
