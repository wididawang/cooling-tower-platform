import type { MaterialCard } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { flushAllRows } from '@renderer/utils/rowFlush'
import type { TowerCardsState } from './useTowerCards'

export function useTowerExport(state: TowerCardsState) {
  const {
    cleanupPrompt, exportDir, reload, setCleaning, setCleanupPrompt, setExportDir, setExportingModel,
    setExportProgress, setFailedExports, setFailedOpen, setTransfer, setVisibleProgress, visibleCards
  } = state

  /** 导出后查一下目录里有没有旧版本；有就弹窗等用户决定删不删，不自动动手 */
  const checkOldExports = async (
    keepFiles: string[],
    models: string[] | null,
    exported: number
  ): Promise<boolean> => {
    const result = await window.api.material.oldExports({ keepFiles, models })
    if (!result.ok) {
      toastError(`查旧导出文件失败：${result.error}`)
      return false
    }
    if (result.data.files.length > 0) {
      setCleanupPrompt({ dir: result.data.dir, keepFiles, exported, previous: result.data.files })
      return true
    }
    return false
  }

  const cleanupOldExports = async (): Promise<void> => {
    if (!cleanupPrompt) return
    setCleaning(true)
    const result = await window.api.material.cleanupOldExports({
      keepFiles: cleanupPrompt.keepFiles,
      files: cleanupPrompt.previous
    })
    setCleaning(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data.deleted > 0) {
      toastSuccess(`已删除 ${result.data.deleted} 个旧文件，只保留最新导出的单台用料 Excel`)
    }
    if (result.data.failed.length > 0) {
      toastError(
        `${result.data.failed.length} 个文件没删掉：${result.data.failed[0]?.file ?? ''}${
          result.data.failed[0]?.reason ? `（${result.data.failed[0].reason}）` : ''
        }`
      )
    }
    setCleanupPrompt(null)
  }

  /** 单张卡导出成一个 Excel：先把在编辑的行全部落库，再写文件 */
  const saveCard = async (card: MaterialCard): Promise<void> => {
    setExportingModel(card.towerModel)
    try {
      await flushAllRows()
      const result = await window.api.material.exportCard(card.towerModel)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setExportDir(result.data.dir)
      const hasOld = await checkOldExports(result.data.files, [card.towerModel], result.data.files.length)
      if (!hasOld) toastSuccess(`「${card.towerModel}」已导出 ${result.data.rows} 行到 ${result.data.dir}`)
    } finally {
      setExportingModel(null)
    }
  }

  const exportAll = async (): Promise<void> => {
    setTransfer('all')
    setExportProgress(null)
    try {
      await flushAllRows()
      const result = await window.api.material.exportAll()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setExportDir(result.data.dir)
      if (result.data.failed.length > 0) {
        setFailedExports(result.data.failed)
        setFailedOpen(false)
        const first = result.data.failed[0]
        toastSuccess(`已导出 ${result.data.files.length} 张卡，共 ${result.data.rows} 行`)
        toastError(
          `${result.data.failed.length} 个文件没写成：${result.data.failed
            .slice(0, 3)
            .map((item) => item.file)
            .join('、')}${first?.reason ? `（${first.reason}）` : ''}`
        )
      } else {
        setFailedExports([])
        setFailedOpen(false)
        // 导成功且没有失败卡时才查旧文件；有失败先让用户看清失败原因，别叠一个确认窗
        const hasOld =
          result.data.files.length > 0
            ? await checkOldExports(result.data.files, null, result.data.files.length)
            : false
        if (!hasOld) toastSuccess(`已导出 ${result.data.files.length} 张卡，共 ${result.data.rows} 行到 ${result.data.dir}`)
      }
    } finally {
      setExportProgress(null)
      setTransfer(null)
    }
  }

  const importFiles = async (): Promise<void> => {
    setTransfer('import')
    try {
      await flushAllRows()
      const result = await window.api.material.importFiles()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      if (!result.data) return
      const data = result.data
      await reload()
      if (data.importedFiles === 0) {
        toastSuccess('已取消导入')
        return
      }
      const summary = data.cards
        .map((item) => `${item.towerModel} ${item.rows} 行${item.created ? '（新建）' : ''}`)
        .join('、')
      toastSuccess(`已导入 ${data.importedFiles} 个文件：${summary}`)
      if (data.warnings.length > 0) toastError(`${data.warnings.length} 处需要看一眼：${data.warnings[0]}`)
      if (data.skipped.length > 0) toastError(`跳过 ${data.skipped.length} 个：${data.skipped[0]?.reason ?? ''}`)
    } finally {
      setTransfer(null)
    }
  }

  const pickDir = async (): Promise<void> => {
    setTransfer('dir')
    try {
      const result = await window.api.material.pickExportDir()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      if (result.data) {
        setExportDir(result.data)
        toastSuccess(`保存目录已切到 ${result.data}`)
      }
    } finally {
      setTransfer(null)
    }
  }

  const openExportDir = async (): Promise<void> => {
    if (!exportDir) return
    const result = await window.api.material.openExportDir()
    if (!result.ok) toastError(result.error)
  }

  /** 有筛选时只导出当前看得见的卡，避免「只想导 2 张却写了 16 个文件」 */
  const exportVisible = async (): Promise<void> => {
    const targets = [...visibleCards]
    if (targets.length === 0) return
    setTransfer('visible')
    setVisibleProgress({ done: 0, total: targets.length })
    try {
      await flushAllRows()
      let rows = 0
      const failed: string[] = []
      const keepFiles: string[] = []
      const okModels: string[] = []
      for (const [index, card] of targets.entries()) {
        setExportingModel(card.towerModel)
        const result = await window.api.material.exportCard(card.towerModel)
        if (result.ok) {
          rows += result.data.rows
          keepFiles.push(...result.data.files)
          okModels.push(card.towerModel)
          setExportDir(result.data.dir)
        } else {
          failed.push(card.towerModel)
        }
        setVisibleProgress({ done: index + 1, total: targets.length })
      }
      const okCount = targets.length - failed.length
      if (failed.length > 0) {
        if (okCount > 0) toastSuccess(`已导出当前 ${okCount} 张卡，共 ${rows} 行`)
        setFailedExports(failed.map((model) => ({ file: `${model}.xlsx`, reason: '这一张没写成，文件可能被占用' })))
        setFailedOpen(false)
        toastError(`${failed.length} 张卡没导成：${failed.slice(0, 3).join('、')}`)
      } else {
        setFailedExports([])
        setFailedOpen(false)
        // 只查这次导出成功的这几张卡的旧文件；没导成的卡不动
        const hasOld = keepFiles.length > 0 ? await checkOldExports(keepFiles, okModels, keepFiles.length) : false
        if (!hasOld && okCount > 0) toastSuccess(`已导出当前 ${okCount} 张卡，共 ${rows} 行`)
      }
    } finally {
      setVisibleProgress(null)
      setExportingModel(null)
      setTransfer(null)
    }
  }

  const exportLabel = exportDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || exportDir

  return { cleanupOldExports, saveCard, exportAll, importFiles, pickDir, openExportDir, exportVisible, exportLabel }
}
