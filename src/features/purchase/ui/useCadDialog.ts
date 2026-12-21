import { useState } from 'react'
import type { DragEvent } from 'react'
import type { CadFileOption, DraftPreview, DraftPreviewRow, InventoryUse } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

interface CadDialogDeps {
  preview: DraftPreview | null
  savingPreview: boolean
  performPreviewSave: (rowsToSave: DraftPreviewRow[], inventoryUse: InventoryUse[], cadPaths?: string[]) => Promise<boolean>
}

export function useCadDialog({ preview, savingPreview, performPreviewSave }: CadDialogDeps) {
  const [cadDialog, setCadDialog] = useState<{
    model: string
    candidates: CadFileOption[]
    selected: string[]
    rows: DraftPreviewRow[]
    inventoryUse: InventoryUse[]
  } | null>(null)
  const [cadLoading, setCadLoading] = useState(false)
  const [cadImporting, setCadImporting] = useState(false)
  const [cadDragActive, setCadDragActive] = useState(false)
  /** 打开「选择 CAD 图纸」：按塔型从冷却塔项目文件的卡片里带出 CAD，默认全选 */
  const openCadDialog = async (rowsToSave: DraftPreviewRow[], inventoryUse: InventoryUse[]): Promise<void> => {
    if (!preview) return
    setCadDialog({ model: preview.model, candidates: [], selected: [], rows: rowsToSave, inventoryUse })
    setCadDragActive(false)
    setCadImporting(false)
    setCadLoading(true)
    const result = await window.api.purchase.cadCandidates(preview.model)
    setCadLoading(false)
    if (!result.ok) {
      // 读卡片失败不挡住导出：弹窗里仍可手动挑 CAD
      toastError(result.error)
      return
    }
    setCadDialog((prev) =>
      prev
        ? {
            ...prev,
            candidates: result.data,
            selected: result.data.map((file) => file.path)
          }
        : prev
    )
  }

  /** 拖入 dwg/dxf：识别后复制进图纸库、登记到当前塔型卡，并直接勾进本次导出 */
  const handleCadDrop = async (event: DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    event.stopPropagation()
    setCadDragActive(false)
    if (!cadDialog || cadImporting || savingPreview) return
    const dropped = Array.from(event.dataTransfer.files ?? [])
    if (dropped.length === 0) {
      toastError('没有拿到拖入的文件，请从资源管理器把 dwg/dxf 拖进来')
      return
    }
    const paths = window.api.purchase.pathsFromDrop(dropped)
    if (paths.length === 0) {
      toastError('系统没读出拖入文件的路径，请改用「手动选择其他 CAD…」')
      return
    }

    const pathKey = (value: string): string => value.replace(/\\/g, '/').toLowerCase()
    const already = cadDialog.candidates
      .filter((file) => paths.some((item) => pathKey(item) === pathKey(file.path)))
      .map((file) => file.path)
    const freshPaths = paths.filter(
      (item) => !cadDialog.candidates.some((file) => pathKey(item) === pathKey(file.path))
    )
    if (freshPaths.length === 0) {
      setCadDialog((prev) => (prev ? { ...prev, selected: Array.from(new Set([...prev.selected, ...already])) } : prev))
      toastSuccess('这些 CAD 已经在当前列表里，已勾选')
      return
    }

    setCadImporting(true)
    const result = await window.api.purchase.importCadForModel(cadDialog.model, freshPaths)
    setCadImporting(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }

    const before = new Set(cadDialog.candidates.map((file) => pathKey(file.path)))
    const added = result.data.files.filter((file) => !before.has(pathKey(file.path))).map((file) => file.path)
    const merged = [
      ...result.data.files,
      ...cadDialog.candidates.filter(
        (file) => !result.data.files.some((item) => pathKey(item.path) === pathKey(file.path))
      )
    ]
    setCadDialog((prev) =>
      prev
        ? {
            ...prev,
            candidates: merged,
            selected: Array.from(new Set([...prev.selected, ...already, ...added]))
          }
        : prev
    )
    if (result.data.skipped.length > 0) {
      toastError(
        `已识别 ${result.data.imported} 个 CAD，跳过 ${result.data.skipped.length} 个：${result.data.skipped
          .slice(0, 3)
          .join('；')}`
      )
    } else {
      toastSuccess(
        `已识别 ${result.data.imported} 个 CAD，登记到塔型卡片「${result.data.workspaceName}」${
          result.data.createdCard ? '（新建）' : ''
        }`
      )
    }
  }

  /** 手动挑卡片里没有的 CAD：只加路径，导出时才复制 */
  const pickMoreCad = async (): Promise<void> => {
    const result = await window.api.purchase.pickCadFiles()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data.length === 0) return
    setCadDialog((prev) => {
      if (!prev) return prev
      const candidates = [...prev.candidates]
      for (const file of result.data) {
        if (!candidates.some((item) => item.path === file.path)) candidates.push(file)
      }
      return {
        ...prev,
        candidates,
        selected: Array.from(new Set([...prev.selected, ...result.data.map((file) => file.path)]))
      }
    })
  }

  /** CAD 弹窗点确认：带着选中的 CAD 真正保存 + 导出整包 */
  const saveWithCad = async (): Promise<void> => {
    if (!cadDialog) return
    const saved = await performPreviewSave(cadDialog.rows, cadDialog.inventoryUse, cadDialog.selected)
    if (saved) setCadDialog(null)
  }

  return {
    cadDialog, setCadDialog, cadLoading, cadImporting, cadDragActive, setCadDragActive,
    openCadDialog, handleCadDrop, pickMoreCad, saveWithCad
  }
}
