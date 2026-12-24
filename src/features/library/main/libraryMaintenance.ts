import { resolveLibraryStorageRoot } from './libraryPaths'
import { cleanupStaleLibraryStaging } from './libraryStorage'
import { reconcileLibraryPendingTasks } from './libraryPending'
import type { LibraryPendingReconcileResult } from './libraryPending'
import { scanLibraryStorageHealth } from './libraryHealth'
import type { LibraryHealthProgress, LibraryStorageHealthReport } from './libraryHealth'
import type { StagingCleanupResult } from './libraryStorage'
import { ensureLibrarySearchIndex } from './librarySearch'
import type { LibrarySearchIndexState } from './librarySearch'

/**
 * 资料库启动后台维护（第 9.1 阶段）：
 * 由主进程在窗口创建之后调度执行，不阻塞首屏；任何一步失败只记日志，不影响正常业务启动。
 * 执行顺序：暂存清理（需借助 Pending 登记判断归属）→ Pending 恢复 → 只读健康扫描。
 * 所有步骤只读或只清理“可确认归属且归属进程已退出”的暂存文件，绝不自动删除受管文件或待认领文件。
 */

export interface LibraryMaintenanceLog {
  info: (message: string) => void
  warn: (message: string, error?: unknown) => void
}

export interface LibraryMaintenanceDeps {
  rootDir: string
  isDbReady: () => boolean
  hasStorageKey: (storageKey: string) => boolean
  log: LibraryMaintenanceLog
  /** 测试可注入调度器；默认 setTimeout(…, 0) 让出当前调用栈后再执行 */
  schedule?: (task: () => void) => void
}

export interface LibraryMaintenanceReport {
  staging: StagingCleanupResult
  pending: LibraryPendingReconcileResult
  health: LibraryStorageHealthReport | null
  progress: LibraryHealthProgress[]
  searchIndex: LibrarySearchIndexState | null
}

/** 立即返回，把维护任务排到窗口创建之后的后台执行 */
export function scheduleLibraryMaintenance(deps: LibraryMaintenanceDeps): void {
  const schedule = deps.schedule ?? ((task: () => void) => { setTimeout(task, 0) })
  schedule(() => {
    void runLibraryMaintenance(deps).catch((error) => deps.log.warn('资料库启动后台维护失败（不影响正常使用）', error))
  })
}

export async function runLibraryMaintenance(deps: LibraryMaintenanceDeps): Promise<LibraryMaintenanceReport> {
  const report: LibraryMaintenanceReport = {
    staging: { removed: 0, kept: [] },
    pending: { cleaned: 0, unclaimed: [], anomalies: [] },
    health: null,
    progress: [],
    searchIndex: null
  }
  const root = resolveLibraryStorageRoot(deps.rootDir)

  // 1) 暂存清理：必须在 Pending 恢复之前执行，否则登记被清理后就无法确认暂存文件归属
  try {
    report.staging = await cleanupStaleLibraryStaging(root)
    if (report.staging.removed > 0) {
      deps.log.info(`已清理资料库上次中断遗留的暂存文件：${report.staging.removed} 个`)
    }
    if (report.staging.kept.length > 0) {
      const sample = report.staging.kept
        .slice(0, 5)
        .map((item) => `${item.name}（${item.reason}）`)
        .join('、')
      deps.log.warn(`资料库暂存文件 ${report.staging.kept.length} 个无法确认是否仍在使用，已保留现场：${sample}`)
    }
  } catch (error) {
    deps.log.warn('清理资料库暂存文件失败，已保留现场', error)
  }

  if (!deps.isDbReady()) {
    deps.log.warn('数据库未就绪，跳过 Pending 登记恢复与资料库健康检查')
    return report
  }

  // 2) Pending 登记恢复：数据库已有记录→清登记；无记录但文件已落位→待认领；文件不存在→清无效登记
  try {
    report.pending = await reconcileLibraryPendingTasks(root, deps.hasStorageKey)
    if (report.pending.cleaned > 0) {
      deps.log.info(`已清理资料库 Pending 登记：${report.pending.cleaned} 条（对应数据已提交或文件不存在）`)
    }
    if (report.pending.unclaimed.length > 0) {
      const sample = report.pending.unclaimed
        .slice(0, 5)
        .map((task) => `${task.storageKey}（${task.operation}，${task.createdAt}）`)
        .join('、')
      deps.log.warn(
        `发现 ${report.pending.unclaimed.length} 个待认领受管文件（数据库没有记录但文件已落位），已保留现场等待人工确认，不自动入库、不自动删除：${sample}`
      )
    }
    for (const anomaly of report.pending.anomalies) {
      deps.log.warn(`资料库 Pending 登记异常，已保留现场：${anomaly.file}（${anomaly.reason}）`)
    }
  } catch (error) {
    deps.log.warn('恢复资料库 Pending 登记失败，已保留现场', error)
  }

  // 2.5) 全文检索索引：检查完整性/数量/版本一致性，缺失或损坏时从原始数据自动重建
  try {
    const searchIndex = await ensureLibrarySearchIndex(root)
    report.searchIndex = searchIndex
    if (searchIndex.rebuilt) {
      deps.log.info(
        `资料库全文检索索引已重建：${searchIndex.indexed} 个文件${searchIndex.failed > 0 ? `，${searchIndex.failed} 个正文读取失败` : ''}（${searchIndex.reason ?? '索引已过期'}）`
      )
    } else {
      deps.log.info(`资料库全文检索索引正常：${searchIndex.indexed} 个文件`)
    }
  } catch (error) {
    deps.log.warn('资料库全文检索索引检查/重建失败（不影响原始文件，搜索会自动回退为文件名/文件夹匹配）', error)
  }

  // 3) 只读健康检查：分批让出事件循环并记录进度；不自动删除或修复任何文件
  try {
    report.health = await scanLibraryStorageHealth(root, {
      onProgress: (progress) => {
        report.progress.push(progress)
        deps.log.info(`资料库健康扫描进度：${progress.stage} 已扫描 ${progress.scanned} 项`)
      }
    })
    const health = report.health
    if (
      health.orphanFiles.length > 0 ||
      health.missingFiles.length > 0 ||
      health.orphanDerived.length > 0 ||
      health.missingDerived.length > 0 ||
      health.unclaimedFiles.length > 0
    ) {
      deps.log.warn(
        `资料库存储一致性检查：未登记受管文件 ${health.orphanFiles.length} 个（${health.orphanFiles.slice(0, 3).join('、')}）；` +
          `数据库引用缺失文件 ${health.missingFiles.length} 个；未登记解析文本 ${health.orphanDerived.length} 个；` +
          `待认领文件 ${health.unclaimedFiles.length} 个；未完成 Pending 登记 ${health.pendingTasks} 条`
      )
    } else {
      deps.log.info(
        `资料库存储一致性检查通过：受管文件 ${health.onDiskFiles} 个，解析文本 ${health.onDiskDerived} 个，待认领 0 个`
      )
    }
  } catch (error) {
    deps.log.warn('资料库存储一致性检查失败（不影响正常使用）', error)
  }
  return report
}