import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { readdir, stat } from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import {
  DEFAULT_LIBRARY_ROOT,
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
  LibraryScanResult,
  LibraryStats
} from '@shared/types'
import {
  clearIndex,
  countByCategory,
  existsPath,
  insertFiles,
  listChildDirs,
  listFiles,
  loadManualCategories,
  replaceDirs,
  setDirCategory as setDirCategoryRows,
  setFileCategory as setFileCategoryRow,
  totals
} from '@features/library/main/libraryRepo'
import type { DirRow } from '@features/library/main/libraryRepo'
import { getSetting, setSetting } from '@features/settings/main/settingsRepo'
import { getSettings } from '@features/settings/main/settingsService'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'

const KEY_LAST_SCAN = 'libraryLastScanAt'

/** 扫描是长任务，进度放内存里给界面轮询，不往 IPC 事件上挂 */
const scanState = { scanning: false, scanned: 0, currentDir: '' }

export function getLibraryRoot(): string {
  return getSettings().libraryRoot || DEFAULT_LIBRARY_ROOT
}

function relativeOf(root: string, target: string): string {
  return path.relative(root, target)
}

function shouldSkipDir(root: string, dirPath: string, name: string): boolean {
  if (LIBRARY_SKIP_DIR_NAMES.includes(name)) return true
  const relative = relativeOf(root, dirPath).toLowerCase()
  return LIBRARY_SKIP_REL_PATHS.some((prefix) => relative === prefix.toLowerCase())
}

/**
 * 整个目录树遍历一遍：只读目录和文件属性，不打开、不改名、不复制。
 * 遇到没权限的目录直接跳过，不让一个坏目录毁掉整次扫描。
 */
export async function scanLibrary(): Promise<LibraryScanResult> {
  if (scanState.scanning) throw new AppError('索引正在重建，请等它跑完')
  const root = getLibraryRoot()
  if (!existsSync(root)) throw new AppError(`资料库根目录不存在：${root}，请到设置里修改`)

  scanState.scanning = true
  scanState.scanned = 0
  scanState.currentDir = root
  const startedAt = Date.now()

  try {
    const manual = loadManualCategories()
    const files: LibraryFile[] = []
    const dirRows = new Map<string, DirRow>()
    const stack: string[] = [root]
    dirRows.set(root, {
      path: root,
      parent: '',
      name: path.basename(root),
      directFiles: 0,
      totalFiles: 0,
      totalBytes: 0
    })

    // 每处理这么多条目就让出一次事件循环，扫描期间界面点别的地方不至于卡死
    const YIELD_EVERY = 200
    let sinceYield = 0

    while (stack.length > 0) {
      const dir = stack.pop()
      if (!dir) continue
      scanState.currentDir = dir
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      const row = dirRows.get(dir) ?? {
        path: dir,
        parent: path.dirname(dir),
        name: path.basename(dir),
        directFiles: 0,
        totalFiles: 0,
        totalBytes: 0
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.')) continue
          if (shouldSkipDir(root, full, entry.name)) continue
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
        if (!entry.isFile()) continue
        const lowerName = entry.name.toLowerCase()
        if (LIBRARY_SKIP_FILE_NAMES.includes(lowerName)) continue
        if (LIBRARY_SKIP_FILE_SUFFIXES.some((suffix) => lowerName.endsWith(suffix))) continue
        if (entry.name.startsWith('~$')) continue
        let size = 0
        let modified = new Date(0).toISOString()
        try {
          const info = await stat(full)
          size = info.size
          modified = info.mtime.toISOString()
        } catch {
          continue
        }
        if (size > LIBRARY_MAX_FILE_BYTES) continue
        const ext = path.extname(entry.name).toLowerCase().replace('.', '') || null
        const manualCategory = manual.get(full)
        const auto = guessLibraryCategory(relativeOf(root, full))
        files.push({
          path: full,
          dir,
          name: entry.name,
          ext,
          sizeBytes: size,
          modifiedAt: modified,
          category: manualCategory ?? auto,
          categorySource: manualCategory ? 'manual' : 'auto'
        })
        row.directFiles += 1
        row.totalBytes += size
        scanState.scanned = files.length
        sinceYield += 1
        if (sinceYield >= YIELD_EVERY) {
          sinceYield = 0
          await new Promise((resolve) => setImmediate(resolve))
        }
      }
      dirRows.set(dir, row)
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

    clearIndex()
    // 分片写入，避免一次性构造过大参数对象
    const batchSize = 2000
    for (let index = 0; index < files.length; index += batchSize) {
      insertFiles(files.slice(index, index + batchSize))
    }
    replaceDirs([...dirRows.values()])

    const scannedAt = new Date().toISOString()
    setSetting(KEY_LAST_SCAN, scannedAt)
    const byCategory = countByCategory()
    const elapsedMs = Date.now() - startedAt
    logger.info(`资料库扫描完成：${files.length} 个文件，用时 ${Math.round(elapsedMs / 1000)} 秒`)
    return {
      totalFiles: files.length,
      totalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      byCategory,
      elapsedMs
    }
  } finally {
    scanState.scanning = false
    scanState.currentDir = ''
  }
}

export function getLibraryStats(): LibraryStats {
  const { totalFiles, totalBytes } = totals()
  return {
    totalFiles,
    totalBytes,
    byCategory: countByCategory(),
    lastScanAt: getSetting(KEY_LAST_SCAN),
    scanning: scanState.scanning,
    scanned: scanState.scanned,
    currentDir: scanState.currentDir
  }
}

export function queryLibrary(query: LibraryQuery): LibraryPage {
  if (totals().totalFiles === 0) {
    throw new AppError(`索引是空的，先点“重建索引”扫一遍 ${getLibraryRoot()}`)
  }
  return listFiles(query)
}

export function libraryTree(parent: string): LibraryDirNode[] {
  const root = getLibraryRoot()
  return listChildDirs(parent || root)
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

export function setDirCategory(dirPath: string, category: LibraryCategory): number {
  const root = pathKey(getLibraryRoot())
  const resolved = path.resolve(dirPath)
  const key = pathKey(resolved)
  if (key !== root && !key.startsWith(root + path.sep)) {
    throw new AppError('只能归类资料库根目录下的文件夹')
  }
  return setDirCategoryRows(resolved, category)
}

function assertInsideLibrary(filePath: string): string {
  const root = pathKey(getLibraryRoot())
  const target = path.resolve(filePath)
  const key = pathKey(target)
  if (key !== root && !key.startsWith(root + path.sep)) {
    throw new AppError('只能操作资料库目录下的文件')
  }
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

/**
 * 导出索引，给“口头查文件”用：
 * 以后要找某个文件，先读 资料索引.json / 资料索引.csv，按分类或关键字筛出绝对路径。
 */
export function exportLibraryIndex(): LibraryExportResult {
  const root = getLibraryRoot()
  const outDir = path.join(root, 'AI产出', '资料索引')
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
    root,
    totalFiles: all.length,
    byCategory: countByCategory(),
    files: all.map((file) => ({
      path: file.path,
      category: file.category,
      size: file.sizeBytes,
      modifiedAt: file.modifiedAt
    }))
  }
  writeFileSync(jsonPath, JSON.stringify(summary), 'utf8')

  const header = '分类,文件名,大小(字节),修改时间,绝对路径\n'
  const rows = all
    .map((file) =>
      [
        file.category === 'closed' ? '闭式' : file.category === 'open' ? '开式' : '未分类',
        `"${file.name.replace(/"/g, '""')}"`,
        String(file.sizeBytes),
        file.modifiedAt,
        `"${file.path.replace(/"/g, '""')}"`
      ].join(',')
    )
    .join('\n')
  writeFileSync(csvPath, `${header}${rows}\n`, 'utf8')

  logger.info(`索引已导出：${jsonPath}`)
  return { jsonPath, csvPath, totalFiles: all.length }
}
