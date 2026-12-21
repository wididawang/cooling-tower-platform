import { BrowserWindow, dialog } from 'electron'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import path from 'path'
import type { CadFileOption, CadImportForModelResult } from '@shared/types'
import { listFiles, listWorkspaces } from '@features/workspace/main/workspaceRepo'
import { createWorkspace, importCadFiles, removeWorkspace } from '@features/workspace/main/workspaceService'
import { normalizeModelKey } from '@features/purchase/main/materialExcel'
import { AppError } from '@main/utils/result'

/** 「冷却塔项目文件」里的 CAD 文件按塔型卡片登记，导出采购单时按型号找同卡片的 CAD */
function collectFromCards(cards: ReturnType<typeof listWorkspaces>): CadFileOption[] {
  const options: CadFileOption[] = []
  const seen = new Set<string>()
  for (const card of cards) {
    const page = listFiles({ workspaceId: card.id, kind: 'cad', page: 1, pageSize: 500 })
    for (const file of page.items) {
      if (seen.has(file.path)) continue
      if (!existsSync(file.path)) continue
      seen.add(file.path)
      options.push({
        id: String(file.id),
        workspaceName: card.name,
        name: file.name,
        path: file.path,
        ext: file.ext,
        sizeBytes: file.sizeBytes,
        modifiedAt: file.modifiedAt
      })
    }
  }
  return options.sort(
    (a, b) => a.workspaceName.localeCompare(b.workspaceName, 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN')
  )
}

export function listCadCandidates(model: string): CadFileOption[] {
  const key = normalizeModelKey(model)
  if (!key) return []
  const cards = listWorkspaces()
  // 先找同型号卡片；同型号卡里没 CAD 时，再放宽到名字互相包含的卡片
  const exact = cards.filter((card) => normalizeModelKey(card.name) === key)
  const fromExact = collectFromCards(exact)
  if (fromExact.length > 0) return fromExact
  const fuzzy = cards.filter((card) => {
    const cardKey = normalizeModelKey(card.name)
    return cardKey.length > 0 && (cardKey.includes(key) || key.includes(cardKey))
  })
  return collectFromCards(fuzzy)
}

/**
 * 采购确认窗拖入 CAD：识别为 dwg/dxf 后复制进图纸库，并登记到当前塔型卡片。
 * 没有同型号卡片时自动新建一张，后续采购单还能按型号带出来。
 */
export async function importCadForModel(model: string, paths: string[]): Promise<CadImportForModelResult> {
  const modelName = model.trim()
  const key = normalizeModelKey(modelName)
  if (!key) throw new AppError('本单没有识别到塔型，无法把 CAD 登记到塔型卡片')

  const cards = listWorkspaces()
  let card = cards.find((item) => normalizeModelKey(item.name) === key)
  let createdCard = false
  if (!card) {
    card = createWorkspace(modelName)
    createdCard = true
  }

  let imported
  try {
    imported = await importCadFiles(card.id, paths)
  } catch (error) {
    // 全部文件都无效时，别把刚建的空卡片留在列表里
    if (createdCard) removeWorkspace(card.id)
    throw error
  }

  return {
    files: listCadCandidates(modelName),
    imported: imported.imported,
    skipped: imported.skipped,
    workspaceId: card.id,
    workspaceName: card.name,
    createdCard
  }
}

/** 手动挑 CAD：只登记路径，不复制；真正复制发生在采购导出建好文件夹之后 */
export async function pickCadFiles(): Promise<CadFileOption[]> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const picked = await dialog.showOpenDialog(window, {
    title: '选择要一起导出的 CAD 图纸',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'CAD 图纸', extensions: ['dwg', 'dxf', 'dwt', 'dgn'] }]
  })
  if (picked.canceled || picked.filePaths.length === 0) return []
  const options: CadFileOption[] = []
  for (const file of picked.filePaths) {
    try {
      const info = await stat(file)
      if (!info.isFile()) continue
      options.push({
        id: `manual:${file}`,
        workspaceName: '手动选择',
        name: path.basename(file),
        path: file,
        ext: path.extname(file).toLowerCase() || null,
        sizeBytes: info.size,
        modifiedAt: info.mtime.toISOString()
      })
    } catch (error) {
      throw new AppError(`读取 CAD 文件失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return options
}
