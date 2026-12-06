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
  设计中: 'bg-[#eef4fb] text-[#1e5aa8]',
  切割中: 'bg-[#fdf3e3] text-[#a4670f]',
  组装中: 'bg-[#eaf7ef] text-[#1e7a3f]',
  已交付: 'bg-[#f1f3f5] text-[#5c6670]',
  已暂停: 'bg-[#fdeeee] text-[#b1352a]'
}

/** 采购三态的文案 + 配色：采购页和仪表盘共用，别两处各写一套 */
export const PURCHASE_STATUS_BADGE: Record<PurchaseStatus, { label: string; className: string }> = {
  draft: { label: '草稿', className: 'bg-[#eef4fb] text-brand' },
  confirmed: { label: '已确认', className: 'bg-[#e8f5ec] text-[#1e7b43]' },
  history: { label: '历史订单', className: 'bg-slate-100 text-slate-500' }
}
