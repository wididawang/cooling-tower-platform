import { BrowserWindow, dialog, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { existsSync } from 'fs'
import { readdir, stat } from 'fs/promises'
import path from 'path'
import {
  addDocCategory,
  categoryNames,
  checkDocumentIndex,
  documentStats,
  findDocumentByPath,
  findDuplicateDocuments,
  getDocument,
  listDocCategories,
  listDocumentLogs,
  listDocuments,
  purgeDocument,
  removeDocumentIndex,
  restoreDocumentIndex,
  saveDocument,
  setDocumentStatus
} from '@features/documents/main/documentsRepo'
import type {
  ArchiveFilesResult,
  DocCategory,
  DocIndexCheckResult,
  DocLog,
  DocStatus,
  DuplicateDocumentGroup,
  TechDocument,
  TechDocumentInput,
  TechDocumentPage,
  TechDocumentQuery,
  TechDocumentStats
} from '@features/documents/types'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

const FOLDER_ARCHIVE_LIMIT = 3000
const FOLDER_SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information', '__pycache__'])

/** 按文件名/扩展名推测归档分类；结果一定落在现有分类列表内 */
export function guessDocCategory(filePath: string, categories: string[]): string {
  const name = path.basename(filePath).toLowerCase()
  const ext = path.extname(name).replace(/^\./, '')
  const pick = (candidate: string): string | null => (categories.includes(candidate) ? candidate : null)
  const rules: [RegExp, string][] = [
    [/标准|规范|gb\d|gb\/t|jb\/t|t\s*\d{3,}|国标|行标/, '标准规范'],
    [/样本|型录|彩页|宣传/, '产品样本'],
    [/方案|选型/, '技术方案'],
    [/计算书|计算|选型计算/, '计算书'],
    [/协议/, '采购技术协议'],
    [/工艺|作业指导|sop|工序/, '工艺文件'],
    [/检验|质检|检测|试验报告|材质单|合格证/, '检验报告'],
    [/安装|调试|施工/, '安装调试'],
    [/运维|手册|说明书|操作|维护|保养/, '运维手册'],
    [/项目|合同|图纸目录|清单|报价/, '项目资料']
  ]
  if (['dwg', 'dxf', 'ipt', 'iam', 'idw', 'sldprt', 'sldasm', 'stp', 'step', 'igs', 'iges'].includes(ext)) {
    const hit = pick('设计图纸')
    if (hit) return hit
  }
  for (const [pattern, category] of rules) {
    if (pattern.test(name)) {
      const hit = pick(category)
      if (hit) return hit
    }
  }
  return pick('其他资料') ?? categories[0] ?? '其他资料'
}

function focusedWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
}

async function requireDocument(id: number, includeDeleted = false): Promise<TechDocument> {
  const doc = await getDocument(id, { includeDeleted })
  if (!doc) throw new AppError('资料档案不存在或已被移除')
  return doc
}

export function queryDocuments(query?: TechDocumentQuery): Promise<TechDocumentPage> {
  return listDocuments(query)
}

export function getDocumentDetail(id: number): Promise<TechDocument> {
  return requireDocument(id, true)
}

export function documentStatsSummary(): TechDocumentStats {
  return documentStats()
}

export function documentCategories(): DocCategory[] {
  return listDocCategories()
}

export function createDocumentCategory(name: string): DocCategory[] {
  return addDocCategory(name)
}

export async function saveDocumentRecord(input: TechDocumentInput): Promise<TechDocument> {
  const categories = categoryNames()
  if (!categories.includes(input.category.trim())) {
    throw new AppError(`资料分类不存在：${input.category}，请先在左侧分类中添加`)
  }
  let ext: string | null = null
  let size = 0
  const filePath = input.filePath.trim()
  if (!filePath) throw new AppError('文件路径不能为空')
  if (input.id) {
    const existing = await requireDocument(input.id)
    if (path.resolve(existing.filePath) === path.resolve(filePath)) {
      ext = existing.fileExt
      size = existing.fileSize
    }
  }
  if (ext === null) {
    try {
      const info = await stat(filePath)
      if (!info.isFile()) throw new AppError('所选路径不是文件，请重新选择文件')
      ext = path.extname(filePath).replace(/^\./, '').toLowerCase() || null
      size = info.size
    } catch (error) {
      if (error instanceof AppError) throw error
      throw new AppError('文件不存在或无法读取，请检查路径')
    }
  }
  return saveDocument({ ...input, filePath }, { ext, size })
}

export async function changeDocumentStatus(id: number, status: DocStatus): Promise<TechDocument> {
  await requireDocument(id)
  if (status !== 'valid' && status !== 'void') throw new AppError('资料状态不正确')
  return setDocumentStatus(id, status)
}

/** 仅移除平台档案索引（软删除，可恢复），不改动磁盘文件 */
export function removeDocumentFromIndex(id: number): void {
  removeDocumentIndex(id)
  logger.info(`移除技术资料索引（保留记录，可恢复；不删原文件）：档案 #${id}`)
}

/** 从「已移除档案」恢复 */
export async function restoreDocumentFromRemoved(id: number): Promise<TechDocument> {
  const restored = await restoreDocumentIndex(id)
  logger.info(`恢复已移除技术资料档案：#${id} ${restored.title}`)
  return restored
}

/** 永久清理已移除档案记录与日志（不碰磁盘原文件） */
export async function purgeRemovedDocument(id: number): Promise<void> {
  const doc = await getDocument(id, { includeDeleted: true })
  if (!doc) throw new AppError('资料档案不存在')
  purgeDocument(id)
  logger.info(`永久清理已移除档案：#${id} ${doc.title}`)
}

/** 重复档案审查报告（按规范化路径分组，不自动合并） */
export function duplicateDocumentReport(): DuplicateDocumentGroup[] {
  return findDuplicateDocuments()
}

/** 将原文件移入系统回收站并移除档案索引（软删除）；二次确认在界面完成，这里只执行 */
export async function trashDocumentFile(id: number): Promise<void> {
  const doc = await requireDocument(id)
  if (!existsSync(doc.filePath)) {
    throw new AppError('原文件已不在磁盘上，无需移入回收站；可直接使用「移除索引」清理档案')
  }
  try {
    await shell.trashItem(doc.filePath)
  } catch {
    throw new AppError('移入回收站失败，请确认文件没有被其他程序占用，或手动删除原文件后再移除索引')
  }
  removeDocumentIndex(id)
  logger.info(`技术资料移入回收站并移除索引：${doc.title} → ${doc.filePath}`)
}

export async function openDocumentFile(id: number): Promise<void> {
  const doc = await requireDocument(id)
  if (!existsSync(doc.filePath)) throw new AppError('原文件已不在原位置，请检查索引状态或重新定位文件')
  const error = await shell.openPath(doc.filePath)
  if (error) throw new AppError(`无法打开文件：${error}`)
}

export async function revealDocumentFile(id: number): Promise<void> {
  const doc = await requireDocument(id)
  if (!existsSync(doc.filePath)) throw new AppError('原文件已不在原位置，无法在文件夹中定位')
  shell.showItemInFolder(doc.filePath)
}

export async function checkDocumentFiles(): Promise<DocIndexCheckResult> {
  const result = await checkDocumentIndex()
  logger.info(`技术资料索引检查：共 ${result.total}，存在 ${result.exists}，缺失 ${result.missing}`)
  return result
}

export function documentLogs(id: number): DocLog[] {
  return listDocumentLogs(id)
}

export async function pickDocumentFiles(): Promise<string[]> {
  const window = focusedWindow()
  const options: OpenDialogOptions = {
    title: '选择要归档的技术资料（可多选）',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: '技术资料（PDF/Word/Excel/PPT/CAD/图片/TXT）',
        extensions: [
          'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx',
          'dwg', 'dxf', 'ipt', 'iam', 'idw', 'sldprt', 'sldasm', 'stp', 'step', 'igs', 'iges',
          'png', 'jpg', 'jpeg', 'bmp', 'gif', 'tif', 'tiff', 'txt', 'md'
        ]
      },
      { name: '所有文件', extensions: ['*'] }
    ]
  }
  const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  return picked.canceled ? [] : picked.filePaths
}

export async function pickDocumentFolder(): Promise<string | null> {
  const window = focusedWindow()
  const options: OpenDialogOptions = {
    title: '选择要归档的文件夹（递归登记其中的文件，不复制不移动）',
    properties: ['openDirectory']
  }
  const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return picked.filePaths[0] ?? null
}

async function archivePaths(paths: string[], category?: string): Promise<ArchiveFilesResult> {
  const categories = categoryNames()
  if (categories.length === 0) throw new AppError('资料分类为空，请先新增分类')
  const result: ArchiveFilesResult = { added: 0, skipped: 0, skippedExamples: [] }
  const seen = new Set<string>()
  for (const raw of paths) {
    const filePath = path.resolve(raw)
    if (seen.has(filePath)) continue
    seen.add(filePath)
    const skip = (reason: string): void => {
      result.skipped += 1
      if (result.skippedExamples.length < 8) result.skippedExamples.push(`${path.basename(filePath)}：${reason}`)
    }
    if (findDocumentByPath(filePath)) {
      skip('已归档')
      continue
    }
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(filePath)
    } catch {
      skip('文件不存在或无法读取')
      continue
    }
    if (!info.isFile()) {
      skip('不是文件')
      continue
    }
    const ext = path.extname(filePath).replace(/^\./, '').toLowerCase() || null
    const title = path.basename(filePath, path.extname(filePath)).trim() || path.basename(filePath)
    const targetCategory = category && categories.includes(category) ? category : guessDocCategory(filePath, categories)
    try {
      await saveDocument(
        {
          docCode: null,
          title,
          category: targetCategory,
          productModel: null,
          projectId: null,
          filePath,
          version: null,
          status: 'valid',
          docDate: null,
          source: '本机归档',
          owner: null,
          note: null
        },
        { ext, size: info.size }
      )
      result.added += 1
    } catch (error) {
      skip(error instanceof AppError ? error.message : '写入档案失败')
    }
  }
  logger.info(`技术资料归档：新增 ${result.added}，跳过 ${result.skipped}（分类：${category ?? '自动识别'}）`)
  return result
}

export function archiveDocumentFiles(paths: string[], category?: string): Promise<ArchiveFilesResult> {
  if (paths.length === 0) throw new AppError('没有选择文件')
  if (paths.length > FOLDER_ARCHIVE_LIMIT) throw new AppError(`一次最多归档 ${FOLDER_ARCHIVE_LIMIT} 个文件`)
  return archivePaths(paths, category)
}

export async function archiveDocumentFolder(dir: string, category?: string): Promise<ArchiveFilesResult> {
  const root = path.resolve(dir)
  let rootInfo: Awaited<ReturnType<typeof stat>>
  try {
    rootInfo = await stat(root)
  } catch {
    throw new AppError('文件夹不存在或无法读取')
  }
  if (!rootInfo.isDirectory()) throw new AppError('所选路径不是文件夹')
  const files: string[] = []
  const stack: string[] = [root]
  let truncated = false
  while (stack.length > 0) {
    const current = stack.pop() as string
    let entries: import('fs').Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (FOLDER_SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        stack.push(full)
      } else if (entry.isFile()) {
        files.push(full)
        if (files.length >= FOLDER_ARCHIVE_LIMIT) {
          truncated = true
          break
        }
      }
    }
    if (truncated) break
  }
  if (files.length === 0) throw new AppError('该文件夹里没有可归档的文件')
  const outcome = await archivePaths(files, category)
  if (truncated) {
    outcome.skippedExamples.unshift(`文件夹文件数超过 ${FOLDER_ARCHIVE_LIMIT} 个，仅登记了前 ${FOLDER_ARCHIVE_LIMIT} 个，剩余请分目录归档`)
  }
  return outcome
}