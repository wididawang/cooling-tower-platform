import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { buildDashboardOverview, searchGlobal } from '@features/dashboard/main/dashboardRepo'
import { listBackups } from '@features/settings/main/backupService'
import { handle } from '@main/ipc/registerIpc'
import { logger } from '@main/utils/logger'
import type { DashboardOverview, GlobalSearchResult } from '@features/dashboard/types'

async function overview(): Promise<DashboardOverview> {
  const data = buildDashboardOverview()
  try {
    const backups = await listBackups()
    if (backups.length > 0) {
      const latest = backups[0]
      data.backups = {
        count: backups.length,
        latestAt: latest.createdAt,
        latestSizeBytes: latest.sizeBytes,
        latestIncludesFiles: Boolean(latest.includesFiles)
      }
    }
  } catch (error) {
    logger.warn('读取备份列表失败（首页备份卡显示为 0）', error)
  }
  return data
}

export function registerDashboardIpc(): void {
  handle(CHANNELS.dashboard.overview, z.undefined(), () => overview())
  handle(CHANNELS.search.global, z.string().max(120), (keyword): GlobalSearchResult => searchGlobal(keyword))
}