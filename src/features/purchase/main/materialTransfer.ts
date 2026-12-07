import { existsSync } from 'fs'
import { mkdir, readdir, rm } from 'fs/promises'
import path from 'path'
import { BrowserWindow, dialog, shell } from 'electron'
import type { MessageBoxOptions, OpenDialogOptions } from 'electron'
import { CHANNELS } from '@shared/channels'
import type {
  MaterialCleanupResult,
  MaterialExportResult,
  MaterialImportCard,
  MaterialImportResult,
  MaterialOldExportsInput,
  MaterialOldExportsResult
} from '@shared/types'
import { categoryRank, qtyProblem } from '@features/purchase/main/categories'
import {
  ensureMaterialCard,
  listMaterialCards,
  listMaterials,
  replaceMaterialsForTower
} from '@features/purchase/main/purchaseRepo'
import {
  modelFromFileName,
  normalizeModelKey,
  readCardWorkbook,
  safeFileName,
  writeCardWorkbook,
  type MaterialSheetRow
} from '@features/purchase/main/materialExcel'
import { getSettings, updateSettings } from '@features/settings/main/settingsService'
import { getBackupDir } from '@main/utils/paths'
import { AppError, toErrorMessage } from '@main/utils/result'

export function getMaterialExportDir(): string {
  return getSettings().materialExportDir
}

async function ensureExportDir(): Promise<string> {
  const dir = getMaterialExportDir()
  try {
    await mkdir(dir, { recursive: true })
  } catch {
    throw new AppError(`保存目录不可用：${dir}，请到设置里换一个目录`)
  }
  return dir
}

/** 在资源管理器里打开单台用料保存目录：目录不存在先建出来 */
export async function openMaterialExportDir(): Promise<void> {
  const dir = await ensureExportDir()
  const failure = await shell.openPath(dir)
  if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
}

function sheetRowsOf(towerModel: string): MaterialSheetRow[] {
  // 用卡片 id 取行，改名/文字列有出入也能导出对的这一卡
  const card = listMaterialCards().find((item) => item.towerModel === towerModel)
  const rows = card ? listMaterials({ cardId: card.id }) : listMaterials({ towerModel })
  const sorted = [...rows].sort(
    (left, right) =>
      categoryRank(left.category) - categoryRank(right.category) ||
      left.spec.localeCompare(right.spec, 'zh-CN', { numeric: true })
  )
  return sorted.map((row) => ({
    category: row.category,
    spec: row.spec,
    qtyPerTower: row.qtyPerTower,
    unit: row.unit,
    note: row.note
  }))
}

function isLocked(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
}

async function writeOne(dir: string, towerModel: string): Promise<{ file: string; rows: number }> {
  const rows = sheetRowsOf(towerModel)
  const file = path.join(dir, `${safeFileName(towerModel)}.xlsx`)
  try {
    await writeCardWorkbook(file, towerModel, rows)
  } catch (error) {
    if (isLocked(error)) {
      throw new AppError(`写不进「${path.basename(file)}」，文件可能正被 Excel 打开，关掉再保存`)
    }
    throw error
  }
  return { file, rows: rows.length }
}

/** 单张卡保存成一个 Excel（各存各的，互不覆盖） */
export async function exportCard(towerModel: string): Promise<MaterialExportResult> {
  const trimmed = towerModel.trim()
  if (!trimmed) throw new AppError('塔型不能为空')
  const dir = await ensureExportDir()
  const one = await writeOne(dir, trimmed)
  return { dir, files: [one.file], rows: one.rows, failed: [] }
}

/** 全部卡片各存一个 Excel，文件名就是塔型名；一个失败不影响其它。逐卡把进度推给界面。 */
export async function exportAllCards(): Promise<MaterialExportResult> {
  const dir = await ensureExportDir()
  const cards = listMaterialCards()
  if (cards.length === 0) throw new AppError('还没有单台用料卡，先建一张再导出')
  const files: string[] = []
  const failed: { file: string; reason: string }[] = []
  let rows = 0
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  for (const [index, card] of cards.entries()) {
    // 进度发不出去（窗口关了）也不能影响导出
    try {
      if (window && !window.isDestroyed()) {
        window.webContents.send(CHANNELS.material.exportProgress, {
          done: index,
          total: cards.length,
          towerModel: card.towerModel
        })
      }
    } catch {
      /* 忽略 */
    }
    try {
      const one = await writeOne(dir, card.towerModel)
      files.push(one.file)
      rows += one.rows
    } catch (error) {
      failed.push({
        file: `${safeFileName(card.towerModel)}.xlsx`,
        // 失败原因尽量说具体：哪个文件、为什么写不进去
        reason: toErrorMessage(error, '写入失败')
      })
    }
  }
  try {
    if (window && !window.isDestroyed()) {
      window.webContents.send(CHANNELS.material.exportProgress, {
        done: cards.length,
        total: cards.length,
        towerModel: ''
      })
    }
  } catch {
    /* 忽略 */
  }
  if (files.length === 0) throw new AppError(failed[0]?.reason ?? '一个文件都没写出来')
  return { dir, files, rows, failed }
}

interface MaterialExportFile {
  file: string
  title: string
}

/** 目录里能读成「单台用料表」的 xlsx；读不开/不是这种表的文件不碰 */
async function listMaterialExportFiles(dir: string, skip: Set<string>): Promise<MaterialExportFile[]> {
  let entries: import('fs').Dirent[] = []
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found: MaterialExportFile[] = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!entry.name.toLowerCase().endsWith('.xlsx')) continue
    // Excel 打开文件时会在旁边放 ~$ 临时锁文件，不碰
    if (entry.name.startsWith('~$')) continue
    const file = path.join(dir, entry.name)
    // 本次刚写出来的文件不用再读一遍
    if (skip.has(path.resolve(file).toLowerCase())) continue
    try {
      const book = await readCardWorkbook(file)
      // 只认带塔型标题的：本软件导出的每一份都写了自己的塔型
      if (!book.title.trim()) continue
      found.push({ file, title: book.title })
    } catch {
      // 用户自己放的其他 Excel、损坏文件都跳过
    }
  }
  return found
}

/**
 * 找出导出目录里之前留下的旧单台用料文件。
 * - models 为 null（全部导出）：本次没写到的单台用料 xlsx 都算旧文件，改名/删卡留下的会在这里。
 * - models 有值（单张导出）：只找标题或文件名对得上这几张卡的旧文件，不动别的卡的导出。
 * 这里只查不删，删不删由界面弹窗让用户决定。
 */
export async function listOldMaterialExports(
  input: MaterialOldExportsInput
): Promise<MaterialOldExportsResult> {
  const dir = await ensureExportDir()
  const keep = input.keepFiles.map((file) => path.resolve(file).toLowerCase())
  const isKeep = (file: string): boolean => keep.includes(path.resolve(file).toLowerCase())
  const modelKeys = input.models === null ? null : new Set(input.models.map(normalizeModelKey))

  const files: string[] = []
  for (const item of await listMaterialExportFiles(dir, new Set(keep))) {
    if (isKeep(item.file)) continue
    if (modelKeys) {
      const titleKey = normalizeModelKey(item.title)
      const nameKey = normalizeModelKey(modelFromFileName(item.file))
      if (!modelKeys.has(titleKey) && !modelKeys.has(nameKey)) continue
    }
    files.push(path.basename(item.file))
  }
  files.sort((left, right) => left.localeCompare(right, 'zh-CN', { numeric: true }))
  return { dir, files }
}

/**
 * 用户确认后删除旧导出的单台用料 Excel。
 * 只接受「保存目录里的 .xlsx 文件名」，并且逐份确认能读成单台用料表；本次刚写的不动。
 */
export async function cleanupOldMaterialExports(
  keepFiles: string[],
  files: string[]
): Promise<MaterialCleanupResult> {
  const dir = path.resolve(await ensureExportDir())
  const keep = keepFiles.map((file) => path.resolve(file).toLowerCase())
  const failed: { file: string; reason: string }[] = []
  let deleted = 0

  for (const name of files) {
    // 只认文件名，不接受路径：防止借这个接口删到目录外面
    if (path.basename(name) !== name || !name.toLowerCase().endsWith('.xlsx')) continue
    const target = path.join(dir, name)
    if (path.dirname(target).toLowerCase() !== dir.toLowerCase()) continue
    if (keep.includes(target.toLowerCase())) continue
    try {
      const book = await readCardWorkbook(target)
      if (!book.title.trim()) continue
      await rm(target)
      deleted += 1
    } catch (error) {
      failed.push({
        file: name,
        reason: error instanceof AppError ? error.message : '删除失败，文件可能正被 Excel 打开'
      })
    }
  }
  return { deleted, failed }
}

/** 换个保存目录：顺手建出来并记住，界面下次直接用 */
export async function pickMaterialExportDir(): Promise<string | null> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: OpenDialogOptions = {
    title: '选择单台用料 Excel 保存目录',
    defaultPath: getMaterialExportDir(),
    properties: ['openDirectory', 'createDirectory']
  }
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  const dir = picked.filePaths[0] ?? ''
  if (!dir) return null
  const settings = await updateSettings({ materialExportDir: dir })
  return settings.materialExportDir
}

interface ParsedFile {
  file: string
  nameModel: string
  title: string
  rows: MaterialSheetRow[]
  warnings: string[]
  /** 这个 Excel 是什么时候导出的（老版本导出的文件没有） */
  exportedAt: string | null
}

interface TargetFile extends ParsedFile {
  towerModel: string
  created: boolean
  /** 覆盖前这张卡有几行，用来给确认框写差异 */
  oldRows: MaterialSheetRow[]
  /** 卡片最后修改时间，用来判断导入的 Excel 是不是旧的 */
  oldUpdatedAt: string | null
}

/** 按文件名（其次工作簿里记的塔型）找到同名卡片；找不到就作为新卡 */
function resolveTarget(
  parsed: ParsedFile,
  byKey: Map<string, string[]>,
  updatedAtOf: Map<string, string>
): TargetFile | null {
  const nameKey = normalizeModelKey(parsed.nameModel)
  const titleKey = parsed.title ? normalizeModelKey(parsed.title) : ''
  const hit = (key: string): string | undefined => {
    if (!key) return undefined
    const list = byKey.get(key) ?? []
    return list.length === 1 ? list[0] : undefined
  }
  const matched = hit(nameKey) ?? hit(titleKey)
  const fallback = parsed.title || parsed.nameModel
  if (matched) {
    return {
      ...parsed,
      towerModel: matched,
      created: false,
      oldRows: sheetRowsOf(matched),
      oldUpdatedAt: updatedAtOf.get(matched) ?? null
    }
  }
  if (!fallback.trim()) return null
  return { ...parsed, towerModel: fallback.trim(), created: true, oldRows: [], oldUpdatedAt: null }
}

function diffText(target: TargetFile): string {
  if (target.created) return '新建卡'
  const oldMap = new Map(target.oldRows.map((row) => [`${row.category}\u0000${row.spec}`, row]))
  const newMap = new Map(target.rows.map((row) => [`${row.category}\u0000${row.spec}`, row]))
  let added = 0
  let removed = 0
  let changed = 0
  for (const key of newMap.keys()) if (!oldMap.has(key)) added += 1
  for (const key of oldMap.keys()) if (!newMap.has(key)) removed += 1
  for (const [key, row] of newMap) {
    const old = oldMap.get(key)
    if (old && old.qtyPerTower !== row.qtyPerTower) changed += 1
  }
  const parts = [`原 ${target.oldRows.length} 行 → 新 ${target.rows.length} 行`]
  if (added > 0) parts.push(`新增 ${added}`)
  if (removed > 0) parts.push(`删除 ${removed}`)
  if (changed > 0) parts.push(`数量变化 ${changed}`)
  return parts.join('，')
}

/** 备份目录名用本机时间：和界面里看到的“导出/修改时间”是同一个时区，对得上 */
function backupStamp(date: Date): string {
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

/** 覆盖前把原卡存一份到 backups 下，导错了还能捡回来 */
async function backupBeforeOverwrite(targets: TargetFile[]): Promise<void> {
  const overwrites = targets.filter((target) => !target.created && target.oldRows.length > 0)
  if (overwrites.length === 0) return
  const stamp = backupStamp(new Date())
  // 同一秒里连着导入两次不能互相盖掉备份，撞名就加序号
  let dir = path.join(getBackupDir(), '单台用料-导入备份', stamp)
  let suffix = 2
  while (existsSync(dir)) {
    dir = path.join(getBackupDir(), '单台用料-导入备份', `${stamp}-${suffix}`)
    suffix += 1
  }
  await mkdir(dir, { recursive: true })
  for (const target of overwrites) {
    await writeCardWorkbook(path.join(dir, `${safeFileName(target.towerModel)}.xlsx`), target.towerModel, target.oldRows)
  }
}

async function confirmImport(targets: TargetFile[], warnings: string[]): Promise<boolean> {
  const created = targets.filter((item) => item.created).length
  const lines = targets
    .map((item) => `${item.towerModel}：${diffText(item)} ← ${path.basename(item.file)}`)
    .join('\n')
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: MessageBoxOptions = {
    type: 'warning',
    title: '导入单台用料',
    message: `将写入 ${targets.length} 张单台用料卡${created > 0 ? `，其中 ${created} 张是新建的` : ''}`,
    detail: [
      lines,
      '',
      '同名卡片里的原有单台用料会被整卡替换；替换前的旧数据会自动备份到 backups\\单台用料-导入备份。',
      warnings.length > 0 ? `另有 ${warnings.length} 处需要留意：\n${warnings.slice(0, 6).join('\n')}` : ''
    ]
      .filter((item) => item !== '')
      .join('\n'),
    buttons: ['覆盖写入', '取消'],
    defaultId: 1,
    cancelId: 1
  }
  const answer = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return answer.response === 0
}

/** 按文件写入；同名卡整卡覆盖（先自动备份），一张失败不影响其它 */
export async function importFiles(files: string[]): Promise<MaterialImportResult> {
  const skipped: { file: string; reason: string }[] = []
  const warnings: string[] = []
  const parsed: ParsedFile[] = []
  for (const file of files) {
    try {
      const book = await readCardWorkbook(file)
      parsed.push({
        file,
        nameModel: modelFromFileName(file),
        title: book.title,
        rows: book.rows,
        exportedAt: book.exportedAt,
        warnings: book.warnings.map((item) => `${path.basename(file)}：${item}`)
      })
    } catch (error) {
      skipped.push({ file, reason: error instanceof AppError ? error.message : '读取失败' })
    }
  }
  if (parsed.length === 0) {
    throw new AppError(
      skipped.length > 0 ? skipped.map((item) => item.reason).join('；') : '没有可以导入的 Excel 文件'
    )
  }
  for (const item of parsed) warnings.push(...item.warnings)

  // 界面和提示里都用本机时区，不能直接印 UTC 的 ISO 片段
  const localTime = (iso: string): string =>
    new Date(iso).toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

  // 一个归一键可能对应多张卡（历史遗留的重名），这种情况不能猜，直接跳过
  const byKey = new Map<string, string[]>()
  const updatedAtOf = new Map<string, string>()
  for (const card of listMaterialCards()) {
    const key = normalizeModelKey(card.towerModel)
    byKey.set(key, [...(byKey.get(key) ?? []), card.towerModel])
    updatedAtOf.set(card.towerModel, card.updatedAt)
  }

  const targets: TargetFile[] = []
  // 这一批里已经收过的卡：两个文件撞同一张卡时只认第一个
  const batch = new Set<string>()
  for (const item of parsed) {
    const target = resolveTarget(item, byKey, updatedAtOf)
    if (!target) {
      skipped.push({ file: item.file, reason: '文件名里没有塔型名，也没读到表内的塔型' })
      continue
    }
    // 文件比卡还旧：覆盖会把后来在软件里改的内容整卡抹掉，必须明说
    if (target.exportedAt && target.oldUpdatedAt && target.exportedAt < target.oldUpdatedAt) {
      warnings.push(
        `${path.basename(item.file)} 是 ${localTime(target.exportedAt)} 导出的，` +
          `比「${target.towerModel}」卡里最后一次修改（${localTime(target.oldUpdatedAt)}）还旧，` +
          '导入会盖掉后来的修改'
      )
    }
    const key = normalizeModelKey(target.towerModel)
    const sameKey = byKey.get(key) ?? []
    if (sameKey.length > 1) {
      skipped.push({
        file: item.file,
        reason: `「${target.towerModel}」有多张名字归一到同一个型号的卡（${sameKey.join('、')}），先去界面改名再导入`
      })
      continue
    }
    if (batch.has(key)) {
      skipped.push({ file: item.file, reason: `和「${target.towerModel}」是同一张卡，只导入第一个文件` })
      continue
    }
    batch.add(key)
    byKey.set(key, [target.towerModel])
    targets.push(target)
  }

  if (targets.length === 0) {
    throw new AppError(skipped.length > 0 ? skipped.map((item) => item.reason).join('；') : '没有可导入的行')
  }

  // 单位与数量对不上（件/张/台 带小数）不拦着导入，但得让人知道是哪几行
  for (const target of targets) {
    for (const row of target.rows) {
      const problem = qtyProblem(row.unit, row.qtyPerTower)
      if (problem) {
        warnings.push(`${path.basename(target.file)}：「${row.category} ${row.spec}」${problem}`)
      }
    }
  }

  if (!(await confirmImport(targets, warnings))) {
    return { importedFiles: 0, cards: [], skipped, warnings }
  }

  // 覆盖前先备份，备份失败就不动库
  try {
    await backupBeforeOverwrite(targets)
  } catch (error) {
    throw new AppError(
      `导入前的自动备份没写成（${error instanceof AppError ? error.message : '磁盘写入失败'}），为了不丢原数据已停止导入`
    )
  }

  const cards: MaterialImportCard[] = []
  let importedFiles = 0
  for (const target of targets) {
    try {
      const created = ensureMaterialCard(target.towerModel)
      const rows = replaceMaterialsForTower(target.towerModel, target.rows)
      cards.push({ towerModel: target.towerModel, rows, created })
      importedFiles += 1
    } catch (error) {
      skipped.push({
        file: target.file,
        reason: `写入「${target.towerModel}」失败：${error instanceof Error ? error.message : '未知错误'}`
      })
    }
  }
  if (cards.length === 0) throw new AppError(skipped[0]?.reason ?? '一张卡都没写进去')
  return { importedFiles, cards, skipped, warnings }
}

export async function pickAndImport(): Promise<MaterialImportResult | null> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: OpenDialogOptions = {
    title: '选择要导入的单台用料 Excel（文件名对应塔型）',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Excel 表格', extensions: ['xlsx', 'xlsm'] }]
  }
  const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return importFiles(picked.filePaths)
}
