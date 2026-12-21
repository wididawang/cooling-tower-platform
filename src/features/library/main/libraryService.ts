import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { readdir, stat } from 'fs/promises'
import path from 'path'
import { app, shell } from 'electron'
import {
  LIBRARY_MAX_FILE_BYTES,
  LIBRARY_SKIP_DIR_NAMES,
  LIBRARY_SKIP_FILE_NAMES,
  LIBRARY_SKIP_FILE_SUFFIXES,
  LIBRARY_SKIP_REL_PATHS,
  guessLibraryCategory
} from '@shared/constants'
import type {
  LibraryCategory,
  LibraryDirNode,
  LibraryExportResult,
  LibraryFile,
  LibraryPage,
  LibraryQuery,
  LibraryScanOptions,
  LibraryScanResult,
  LibraryStats
} from '@shared/types'
import {
  activateGeneration,
  cleanupGenerationRows,
  cleanupInactiveGenerationRows,
  countByCategory,
  countByRoot,
  countExtracted,
  copyActiveRootRows,
  createScanGeneration,
  existsPath,
  failGeneration,
  failStaleStagingGenerations,
  getActiveGeneration,
  insertFilesForGeneration,
  listChildDirs,
  listFiles,
  loadExtracted,
  loadManualCategories,
  pruneOutsideRoots,
  replaceDirsForGeneration,
  setDirCategory as setDirCategoryRows,
  setFileCategory as setFileCategoryRow,
  totals
} from '@features/library/main/libraryRepo'
import type { DirRow } from '@features/library/main/libraryRepo'
import { analyseFile, canExtract, EXTRACT_MAX_FILES } from '@features/library/main/libraryContent'
import { getSetting } from '@features/settings/main/settingsRepo'
import { getSettings, saveLibraryRoots } from '@features/settings/main/settingsService'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

const KEY_LAST_SCAN = 'libraryLastScanAt'

/** 扫描是长任务，进度放内存里给界面轮询，不往 IPC 事件上挂 */
const scanState = {
  scanning: false,
  scanned: 0,
  currentDir: '',
  cancelRequested: false,
  generationId: null as number | null
}

class ScanCancelledError extends Error {
  constructor() {
    super('扫描已取消')
  }
}

/** 用户自定义的来源目录；可以一个都没有（界面上全关掉时索引为空） */
export function getLibraryRoots(): string[] {
  const settings = getSettings()
  return (settings.libraryRoots ?? []).map((item) => item.trim()).filter((item) => item.length > 0)
}

/** 兼容旧代码：第一个来源目录 */
export function getLibraryRoot(): string {
  return getLibraryRoots()[0] ?? ''
}

export function addLibraryRoot(dirPath: string): string[] {
  const value = dirPath.trim()
  if (!value) throw new AppError('目录路径不能为空')
  if (!existsSync(value)) throw new AppError(`目录不存在：${value}`)
  const roots = saveLibraryRoots([...getLibraryRoots(), value])
  pruneOutsideRoots(roots)
  return roots
}

export function removeLibraryRoot(dirPath: string): string[] {
  const key = pathKey(dirPath)
  const remaining = getLibraryRoots().filter((item) => pathKey(item) !== key)
  // 允许全部关掉：只摘界面上的来源记录和它的索引，磁盘文件不动
  const roots = saveLibraryRoots(remaining)
  pruneOutsideRoots(roots)
  return roots
}

/** 启动时对齐一次：来源目录被改过（尤其从设置页换过目录），把不属于任何来源的旧索引清掉 */
export function syncLibraryIndexRoots(): void {
  pruneOutsideRoots(getLibraryRoots())
  try {
    failStaleStagingGenerations()
    void cleanupInactiveGenerationRows().catch((error) => logger.warn('清理旧索引 generation 失败', error))
  } catch (error) {
    logger.warn('清理旧索引 generation 状态失败', error)
  }
}

/** 界面点“取消扫描”：扫描在下一个检查点停下，旧索引保持不变 */
export function cancelLibraryScan(): boolean {
  if (!scanState.scanning) return false
  scanState.cancelRequested = true
  return true
}

function relativeOf(root: string, target: string): string {
  return path.relative(root, target)
}

function shouldSkipDir(root: string, dirPath: string, name: string): boolean {
  if (LIBRARY_SKIP_DIR_NAMES.includes(name)) return true
  const relative = relativeOf(root, dirPath).toLowerCase()
  return LIBRARY_SKIP_REL_PATHS.some((prefix) => relative === prefix.toLowerCase())
}

function checkCancelled(): void {
  if (scanState.cancelRequested) throw new ScanCancelledError()
}

/**
 * 把用户定义的每个来源目录都遍历一遍：只读目录和文件属性，不打开、不改名、不复制。
 * TASK-04：扫描结果先写 staging generation，全部成功后在短事务里原子切换为 active；
 * 任何一步失败/取消都只丢弃 staging，旧索引保持可用。默认严格模式（来源目录缺失/不可读直接失败），
 * 传 allowPartial 时才允许跳过不可访问的来源并标记 partial。
 */
export async function scanLibrary(options: LibraryScanOptions = {}): Promise<LibraryScanResult> {
  if (scanState.scanning) throw new AppError('索引正在重建，请等它跑完')
  const allowPartial = options.allowPartial === true
  const configured = getLibraryRoots()
  if (configured.length === 0) throw new AppError('还没有来源目录，先点“＋添加目录”选一个文件夹，再扫描')

  const roots: string[] = []
  const skippedRoots: string[] = []
  const rootStatuses: { path: string; status: 'scanned' | 'skipped'; reason?: string }[] = []
  for (const root of configured) {
    if (!existsSync(root)) {
      skippedRoots.push(root)
      rootStatuses.push({ path: root, status: 'skipped', reason: '来源目录不存在' })
      continue
    }
    try {
      await readdir(root)
      roots.push(root)
      rootStatuses.push({ path: root, status: 'scanned' })
    } catch {
      skippedRoots.push(root)
      rootStatuses.push({ path: root, status: 'skipped', reason: '来源目录无法读取' })
    }
  }
  if (skippedRoots.length > 0) {
    if (!allowPartial) {
      throw new AppError(`来源目录不存在或无法访问：${skippedRoots.join('、')}。修复目录或勾选“允许跳过不可访问目录”后再扫描。`)
    }
    logger.warn(`以下来源目录当前不可访问，本次跳过：${skippedRoots.join('、')}`)
  }
  if (roots.length === 0) {
    throw new AppError(`来源目录都不存在或不可访问：${configured.join('、')}。请先添加一个可访问的文件夹并重新扫描`)
  }

  scanState.scanning = true
  scanState.scanned = 0
  scanState.currentDir = roots[0] ?? ''
  scanState.cancelRequested = false
  const startedAt = Date.now()
  const startedAtIso = new Date(startedAt).toISOString()
  let extracted = 0
  let parsed = 0
  let skippedCount = skippedRoots.length
  let scannedDirCount = 0
  let statErrorCount = 0
  let permissionErrorCount = skippedRoots.length
  let skippedRuleCount = 0
  let duplicatePathCount = 0
  let generationId: number | null = null
  let activated = false

  try {
    generationId = createScanGeneration(startedAtIso)
    scanState.generationId = generationId

    const manual = loadManualCategories()
    const cachedExtracts = loadExtracted()
    let totalFiles = 0
    let totalBytes = 0
    let pending: LibraryFile[] = []
    const dirRows = new Map<string, DirRow>()
    const seenPaths = new Set<string>()

    const flushPending = (): void => {
      if (pending.length === 0 || generationId === null) return
      insertFilesForGeneration(generationId, pending)
      pending = []
    }

    // 每处理这么多条目就让出一次事件循环，扫描期间界面点别的地方不至于卡死
    const YIELD_EVERY = 200
    let sinceYield = 0

    for (const root of roots) {
      checkCancelled()
      scanState.currentDir = root
      dirRows.set(root, {
        path: root,
        parent: '',
        name: path.basename(root),
        directFiles: 0,
        totalFiles: 0,
        totalBytes: 0
      })
      const stack: string[] = [root]

      while (stack.length > 0) {
        checkCancelled()
        const dir = stack.pop()
        if (!dir) continue
        scanState.currentDir = dir
        let entries
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch {
          // 根目录不可读已在入口拦截；子目录无权限时跳过并计入 skipped
          permissionErrorCount += 1
          skippedCount += 1
          continue
        }
        scannedDirCount += 1
        const row = dirRows.get(dir) ?? {
          path: dir,
          parent: path.dirname(dir),
          name: path.basename(dir),
          directFiles: 0,
          totalFiles: 0,
          totalBytes: 0
        }
        for (const entry of entries) {
          checkCancelled()
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            if (entry.name.startsWith('.')) {
              skippedRuleCount += 1
              continue
            }
            if (shouldSkipDir(root, full, entry.name)) {
              skippedRuleCount += 1
              continue
            }
            stack.push(full)
            if (!dirRows.has(full)) {
              dirRows.set(full, {
                path: full,
                parent: dir,
                name: entry.name,
                directFiles: 0,
                totalFiles: 0,
                totalBytes: 0
              })
            }
            continue
          }
          if (!entry.isFile()) {
            skippedRuleCount += 1
            continue
          }
          const lowerName = entry.name.toLowerCase()
          if (LIBRARY_SKIP_FILE_NAMES.includes(lowerName)) {
            skippedRuleCount += 1
            continue
          }
          if (LIBRARY_SKIP_FILE_SUFFIXES.some((suffix) => lowerName.endsWith(suffix))) {
            skippedRuleCount += 1
            continue
          }
          if (entry.name.startsWith('~$')) {
            skippedRuleCount += 1
            continue
          }
          let size = 0
          let modified = new Date(0).toISOString()
          try {
            const info = await stat(full)
            size = info.size
            modified = info.mtime.toISOString()
          } catch {
            statErrorCount += 1
            skippedCount += 1
            continue
          }
          if (size > LIBRARY_MAX_FILE_BYTES) {
            skippedRuleCount += 1
            continue
          }
          if (seenPaths.has(full)) {
            duplicatePathCount += 1
            continue
          }
          seenPaths.add(full)
          const ext = path.extname(entry.name).toLowerCase().replace('.', '') || null
          const manualCategory = manual.get(full)
          const auto = guessLibraryCategory(relativeOf(root, full))

          let summary = ''
          let keywords = ''
          if (ext && canExtract(ext, size)) {
            // 文件没改过就用上次抽好的内容，重建索引不用把上万份表格再解一遍
            const cached = cachedExtracts.get(full)
            if (cached && cached.modifiedAt === modified) {
              summary = cached.summary
              keywords = cached.keywords
              extracted += 1
            } else if (parsed < EXTRACT_MAX_FILES) {
              parsed += 1
              checkCancelled()
              const analysis = await analyseFile(full, ext)
              summary = analysis.summary
              keywords = analysis.keywords
              if (summary) extracted += 1
            }
          }

          pending.push({
            path: full,
            dir,
            name: entry.name,
            ext,
            sizeBytes: size,
            modifiedAt: modified,
            category: manualCategory ?? auto,
            categorySource: manualCategory ? 'manual' : 'auto',
            root,
            summary,
            keywords
          })
          totalFiles += 1
          totalBytes += size
          row.directFiles += 1
          row.totalBytes += size
          scanState.scanned = totalFiles
          if (pending.length >= 2000) flushPending()
          sinceYield += 1
          if (sinceYield >= YIELD_EVERY) {
            sinceYield = 0
            await new Promise((resolve) => setImmediate(resolve))
          }
        }
        dirRows.set(dir, row)
      }
    }

    // 子目录先算完再往父目录累加，最后每个目录都带“含子目录总数”
    const sorted = [...dirRows.values()].sort((left, right) => right.path.length - left.path.length)
    for (const dir of sorted) {
      dir.totalFiles += dir.directFiles
      const parent = dirRows.get(dir.parent)
      if (parent) {
        parent.totalFiles += dir.totalFiles
        parent.totalBytes += dir.totalBytes
      }
    }

    checkCancelled()
    flushPending()

    // 部分扫描：不可访问的来源目录不能从新索引里消失，沿用 active generation 里的旧索引行
    let carriedFiles = 0
    let carriedDirs = 0
    let carriedBytes = 0
    for (const skippedRoot of skippedRoots) {
      const carried = copyActiveRootRows(generationId, skippedRoot)
      carriedFiles += carried.files
      carriedDirs += carried.dirs
      carriedBytes += carried.bytes
    }
    if (carriedFiles > 0) {
      logger.warn(`以下不可访问来源沿用旧索引：${skippedRoots.join('、')}（${carriedFiles} 个文件）`)
    }

    replaceDirsForGeneration(generationId, [...dirRows.values()])
    checkCancelled()

    const elapsedMs = Date.now() - startedAt
    const scannedAt = new Date().toISOString()
    const partial = skippedCount > 0
    const expectedFiles = totalFiles + carriedFiles
    const expectedDirs = dirRows.size + carriedDirs
    const { oldGenerationId } = activateGeneration(
      generationId,
      expectedFiles,
      expectedDirs,
      elapsedMs,
      partial,
      skippedCount,
      scannedAt,
      {
        roots: rootStatuses,
        scannedDirCount,
        statErrorCount,
        permissionErrorCount,
        skippedRuleCount,
        duplicatePathCount
      }
    )
    totalFiles = expectedFiles
    totalBytes += carriedBytes
    activated = true
    scanState.generationId = null

    // 旧 generation 的索引行不在切换事务里删，事务外分批清理，失败不影响新索引
    if (oldGenerationId !== null) {
      void cleanupGenerationRows(oldGenerationId)
        .then((deleted) => logger.info(`已异步清理旧索引 generation ${oldGenerationId}（${deleted} 行）`))
        .catch((error) => logger.warn(`清理旧索引 generation ${oldGenerationId} 失败（不影响当前索引）`, error))
    }

    if (partial) {
      logger.warn(`本次扫描为部分扫描：跳过 ${skippedCount} 个不可访问的目录/文件`)
    }
    const byCategory = countByCategory()
    logger.info(
      `资料库扫描完成：${totalFiles} 个文件（${roots.length} 个来源目录，${extracted} 个抽出内容，generation ${generationId}），用时 ${Math.round(elapsedMs / 1000)} 秒`
    )
    return {
      totalFiles,
      totalBytes,
      byCategory,
      elapsedMs,
      generationId,
      partial,
      skippedCount
    }
  } catch (error) {
    const elapsedMs = Date.now() - startedAt
    if (generationId !== null && !activated) {
      if (error instanceof ScanCancelledError) {
        failGeneration(generationId, 'cancelled', '用户取消扫描', elapsedMs, skippedCount, skippedCount > 0)
        logger.info(`资料库扫描已取消，旧索引保持不变（staging generation ${generationId} 已丢弃）`)
        throw new AppError('扫描已取消，原有索引保持不变')
      }
      const message = error instanceof Error ? error.message : String(error)
      failGeneration(generationId, 'failed', message, elapsedMs, skippedCount, skippedCount > 0)
      logger.warn(`资料库扫描失败，旧索引保持不变（staging generation ${generationId} 已丢弃）：${message}`)
      if (error instanceof AppError) throw error
      throw new AppError(`扫描失败，原有索引保持不变：${message}`)
    }
    throw error
  } finally {
    scanState.scanning = false
    scanState.scanned = 0
    scanState.currentDir = ''
    scanState.cancelRequested = false
    scanState.generationId = null
  }
}

export function getLibraryStats(): LibraryStats {
  const { totalFiles, totalBytes } = totals()
  const roots = getLibraryRoots()
  const byRoot = countByRoot()
  // 老索引没有 root 字段（空串），算到第一个来源目录上，界面上不至于显示 0
  if (byRoot[''] !== undefined) {
    const primary = roots[0] ?? ''
    byRoot[primary] = (byRoot[primary] ?? 0) + (byRoot[''] ?? 0)
    delete byRoot['']
  }
  const active = getActiveGeneration()
  return {
    totalFiles,
    totalBytes,
    byCategory: countByCategory(),
    lastScanAt: getSetting(KEY_LAST_SCAN),
    scanning: scanState.scanning,
    scanned: scanState.scanned,
    currentDir: scanState.currentDir,
    roots,
    byRoot,
    extracted: countExtracted(),
    generationId: active ? Number(active.id) : undefined,
    partial: active ? Number(active.partial_scan) === 1 : undefined,
    skippedCount: active ? Number(active.skipped_count) : undefined
  }
}

export function queryLibrary(query: LibraryQuery): LibraryPage {
  // 空索引是正常状态：界面按统计卡显示“还没建索引”，这里返回空页，不抛错刷日志
  return listFiles(query)
}

export function libraryTree(parent: string): LibraryDirNode[] {
  const roots = getLibraryRoots()
  // 不传父目录时把所有来源目录的顶层节点一起返回，左侧目录树能按来源分组
  if (!parent) return roots.flatMap((root) => listChildDirs(root))
  return listChildDirs(parent)
}

export function setFileCategory(filePath: string, category: LibraryCategory): LibraryStats {
  if (!existsPath(filePath)) throw new AppError('索引里没有这个文件，先重建索引')
  setFileCategoryRow(filePath, category)
  return getLibraryStats()
}

/** Windows 路径不区分大小写，比较时统一转小写，免得 G:\lc 和 g:\LC 被当成两个目录 */
function pathKey(value: string): string {
  return process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value)
}

function insideAnyRoot(filePath: string): string {
  const resolved = path.resolve(filePath)
  const key = pathKey(resolved)
  const hit = getLibraryRoots().find((root) => {
    const rootKeyValue = pathKey(root)
    return key === rootKeyValue || key.startsWith(rootKeyValue + path.sep)
  })
  if (!hit) throw new AppError('只能操作来源目录下的文件')
  return resolved
}

export function setDirCategory(dirPath: string, category: LibraryCategory): number {
  const resolved = insideAnyRoot(dirPath)
  return setDirCategoryRows(resolved, category)
}

function assertInsideLibrary(filePath: string): string {
  const target = insideAnyRoot(filePath)
  if (!existsSync(target)) throw new AppError('文件已被移动或删除，请重建索引')
  return target
}

export async function openLibraryFile(filePath: string): Promise<void> {
  const target = assertInsideLibrary(filePath)
  const failure = await shell.openPath(target)
  if (failure.length > 0) throw new AppError(`打开失败：${failure}`)
}

export function revealLibraryFile(filePath: string): void {
  shell.showItemInFolder(assertInsideLibrary(filePath))
}

/** 第一个来源目录带 AI产出 子目录时沿用老位置，否则导出到应用数据目录，绝不往别人的盘里乱建目录 */
function exportOutDir(): string {
  const primary = getLibraryRoot()
  if (primary && existsSync(path.join(primary, 'AI产出'))) return path.join(primary, 'AI产出', '资料索引')
  return path.join(app.getPath('userData'), '资料索引')
}

/**
 * 导出索引，给“口头查文件”用：
 * 以后要找某个文件，先读 资料索引.json / 资料索引.csv，按分类或关键字筛出绝对路径。
 */
export function exportLibraryIndex(): LibraryExportResult {
  const roots = getLibraryRoots()
  const outDir = exportOutDir()
  mkdirSync(outDir, { recursive: true })
  const page = listFiles({ page: 1, pageSize: 500 })
  if (page.total === 0) throw new AppError('索引是空的，先重建索引')

  const all: LibraryFile[] = []
  for (let current = 1; current <= Math.ceil(page.total / 500); current += 1) {
    all.push(...listFiles({ page: current, pageSize: 500 }).items)
  }

  const jsonPath = path.join(outDir, '资料索引.json')
  const csvPath = path.join(outDir, '资料索引.csv')
  const summary = {
    generatedAt: new Date().toISOString(),
    roots,
    totalFiles: all.length,
    byCategory: countByCategory(),
    files: all.map((file) => ({
      path: file.path,
      root: file.root,
      category: file.category,
      size: file.sizeBytes,
      modifiedAt: file.modifiedAt,
      summary: file.summary,
      keywords: file.keywords
    }))
  }
  writeFileSync(jsonPath, JSON.stringify(summary), 'utf8')

  const header = '分类,来源目录,文件名,大小(字节),修改时间,关键词,绝对路径\n'
  const rows = all
    .map((file) =>
      [
        file.category === 'closed' ? '闭式' : file.category === 'open' ? '开式' : '未分类',
        `"${file.root.replace(/"/g, '""')}"`,
        `"${file.name.replace(/"/g, '""')}"`,
        String(file.sizeBytes),
        file.modifiedAt,
        `"${file.keywords.replace(/"/g, '""')}"`,
        `"${file.path.replace(/"/g, '""')}"`
      ].join(',')
    )
    .join('\n')
  writeFileSync(csvPath, `${header}${rows}\n`, 'utf8')

  logger.info(`索引已导出：${jsonPath}`)
  return { jsonPath, csvPath, totalFiles: all.length }
}