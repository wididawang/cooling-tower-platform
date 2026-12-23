import { randomUUID } from 'crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { bumpRevision } from '@features/engineering/main/engineeringRepo'
import type {
  EngineeringFileSet,
  FileBindingInput,
  FileSetDetail,
  FileSetEntry,
  FileSetIssue
} from '@features/engineering/types'

/**
 * V4.0 P3 工程文件索引：
 * - 只记录用户绑定的原始目录 / 主文件，只读扫描生成条目索引，不复制、不移动、不重命名、不修改文件
 * - 目录或文件不可访问时直接报错，保留原有索引，绝不静默写入空索引覆盖
 * - 每次读取都重新检查存在状态；Inventor 装配依赖只按文件名做提示级核对
 */

type Db = ReturnType<typeof getDb>

const MAX_SCAN_FILES = 5000
const MAX_SCAN_DEPTH = 12
const MAX_IAM_BYTES = 80 * 1024 * 1024

function nowIso(): string {
  return new Date().toISOString()
}

function cleanPath(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  if (!text) return null
  let norm = path.normalize(text)
  // 盘符根目录（G:\）和 UNC 根保留，其他路径去掉末尾分隔符
  if (norm.length > 3 && /[\\/]$/.test(norm)) norm = norm.replace(/[\\/]+$/, '')
  return norm
}

function requireAbsolute(value: string, label: string): string {
  if (!path.isAbsolute(value)) throw new AppError(`${label}必须是绝对路径：${value}`)
  return value
}

function isDir(target: string): boolean {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

function isFile(target: string): boolean {
  try {
    return statSync(target).isFile()
  } catch {
    return false
  }
}

function pathKey(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function assertConfigExists(db: Db, configId: string): void {
  const row = db.prepare('SELECT id FROM tower_configurations WHERE id = ?').get(configId) as
    | { id: string }
    | undefined
  if (!row) throw new AppError('配置不存在')
}

interface FileSetRow {
  id: string
  configuration_id: string
  revision_id: string | null
  cad_directory: string | null
  cad_main_file: string | null
  inventor_directory: string | null
  inventor_assembly_file: string | null
  source_root: string | null
  created_at: string
  updated_at: string
}

function mapSet(row: FileSetRow): EngineeringFileSet {
  return {
    id: row.id,
    configurationId: row.configuration_id,
    revisionId: row.revision_id,
    cadDirectory: row.cad_directory,
    cadMainFile: row.cad_main_file,
    inventorDirectory: row.inventor_directory,
    inventorAssemblyFile: row.inventor_assembly_file,
    sourceRoot: row.source_root,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function readSet(db: Db, configId: string): EngineeringFileSet | null {
  const row = db
    .prepare('SELECT * FROM engineering_file_sets WHERE configuration_id = ?')
    .get(configId) as unknown as FileSetRow | undefined
  return row ? mapSet(row) : null
}

interface EntryRow {
  id: string
  file_set_id: string
  relative_path: string
  absolute_path: string
  file_name: string
  file_extension: string | null
  file_role: string | null
  file_size: number | null
  modified_at: string | null
  file_hash: string | null
  exists_status: string
  created_at: string
  updated_at: string
}

function mapEntry(row: EntryRow): FileSetEntry {
  const status = row.exists_status === 'exists' || row.exists_status === 'missing' ? row.exists_status : 'unknown'
  return {
    id: row.id,
    relativePath: row.relative_path,
    absolutePath: row.absolute_path,
    fileName: row.file_name,
    fileExtension: row.file_extension,
    fileRole: row.file_role ?? 'other',
    fileSize: row.file_size,
    modifiedAt: row.modified_at,
    fileHash: row.file_hash,
    existsStatus: status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function listEntries(db: Db, setId: string): FileSetEntry[] {
  const rows = db
    .prepare('SELECT * FROM engineering_file_entries WHERE file_set_id = ? ORDER BY relative_path')
    .all(setId) as unknown as EntryRow[]
  return rows.map(mapEntry)
}

// ---------- Inventor 装配依赖（提示级） ----------

function readInventorReferences(iamPath: string): string[] {
  let buffer: Buffer
  try {
    if (statSync(iamPath).size > MAX_IAM_BYTES) return []
    buffer = readFileSync(iamPath)
  } catch {
    return []
  }
  const names = new Set<string>()
  const self = path.basename(iamPath).toLowerCase()
  for (const text of [buffer.toString('utf16le'), buffer.toString('latin1')]) {
    const pattern = /[A-Za-z0-9_\u4e00-\u9fff .\-()（）]{1,120}\.(?:ipt|iam)/gi
    let matched: RegExpExecArray | null
    while ((matched = pattern.exec(text)) !== null) {
      const base = matched[0].split(/[\\/]/).pop()?.trim().toLowerCase()
      if (!base || base.length < 5) continue
      if (base.endsWith('.iam') && base === self) continue
      names.add(base)
    }
  }
  return [...names]
}

// ---------- 问题汇总 ----------

function buildIssues(set: EngineeringFileSet | null, entries: FileSetEntry[], checkReferences: boolean): FileSetIssue[] {
  const issues: FileSetIssue[] = []
  if (!set) {
    issues.push({
      level: 'warn',
      code: 'FILE_NOT_BOUND',
      message: '工程文件尚未绑定：到「工程资料库」给这套配置绑定 CAD 图纸目录、CAD 主图和 Inventor 模型目录'
    })
    return issues
  }

  const checkDir = (dir: string | null, label: string, code: string): boolean => {
    if (!dir) {
      issues.push({ level: 'warn', code: `${code}_UNBOUND`, message: `${label}未绑定` })
      return false
    }
    if (!isDir(dir)) {
      issues.push({ level: 'error', code: `${code}_UNAVAILABLE`, message: `${label}无法访问：${dir}` })
      return false
    }
    return true
  }

  checkDir(set.sourceRoot, '原始资料根目录', 'SOURCE_ROOT')
  checkDir(set.cadDirectory, 'CAD 图纸目录', 'CAD_DIR')
  if (!set.cadMainFile) {
    issues.push({ level: 'warn', code: 'CAD_MAIN_UNBOUND', message: 'CAD 主图未绑定' })
  } else if (!isFile(set.cadMainFile)) {
    issues.push({ level: 'error', code: 'CAD_MAIN_MISSING', message: `CAD 主图找不到：${set.cadMainFile}` })
  }
  const inventorDirOk = checkDir(set.inventorDirectory, 'Inventor 模型目录', 'INVENTOR_DIR')
  if (!set.inventorAssemblyFile) {
    issues.push({ level: 'warn', code: 'INVENTOR_MAIN_UNBOUND', message: 'Inventor 装配主文件未绑定' })
  } else if (!isFile(set.inventorAssemblyFile)) {
    issues.push({
      level: 'error',
      code: 'INVENTOR_MAIN_MISSING',
      message: `Inventor 装配主文件找不到：${set.inventorAssemblyFile}`
    })
  }

  const missing = entries.filter((entry) => entry.existsStatus === 'missing')
  if (missing.length > 0) {
    const sample = missing.slice(0, 3).map((entry) => entry.fileName).join('、')
    issues.push({
      level: 'error',
      code: 'FILE_MISSING',
      message: `有 ${missing.length} 个已索引的工程文件找不到：${sample}${missing.length > 3 ? ' 等' : ''}`
    })
  }

  if (checkReferences && inventorDirOk && set.inventorAssemblyFile && isFile(set.inventorAssemblyFile)) {
    const references = readInventorReferences(set.inventorAssemblyFile)
    if (references.length > 0) {
      const known = new Set(
        entries
          .filter((entry) => entry.relativePath.startsWith('inventor/'))
          .map((entry) => entry.fileName.toLowerCase())
      )
      const absent = references.filter((name) => !known.has(name))
      if (absent.length > 0) {
        const sample = absent.slice(0, 3).join('、')
        issues.push({
          level: 'warn',
          code: 'INVENTOR_DEP_MISSING',
          message: `Inventor 装配引用的 ${absent.length} 个文件在模型目录里按文件名找不到：${sample}${absent.length > 3 ? ' 等' : ''}（只按文件名核对，未解析装配结构）`
        })
      }
    }
  }

  return issues
}

// ---------- 读取 / 检查 ----------

/**
 * 读取并检查某套配置的工程文件绑定：
 * 每次调用都重新 stat 已索引条目；record=true 时把最新存在状态写回索引表。
 */
export function getFileSetDetail(
  configId: string,
  opts: { record?: boolean; checkReferences?: boolean } = {}
): FileSetDetail {
  const db = getDb()
  assertConfigExists(db, configId)
  const set = readSet(db, configId)
  const stored = set ? listEntries(db, set.id) : []
  const now = nowIso()
  const changed: Array<{ id: string; status: FileSetEntry['existsStatus'] }> = []
  const entries: FileSetEntry[] = stored.map((entry) => {
    const status: FileSetEntry['existsStatus'] = isFile(entry.absolutePath) ? 'exists' : 'missing'
    if (status === entry.existsStatus) return entry
    changed.push({ id: entry.id, status })
    return { ...entry, existsStatus: status }
  })
  if (opts.record !== false && set && changed.length > 0) {
    const update = db.prepare('UPDATE engineering_file_entries SET exists_status = ?, updated_at = ? WHERE id = ?')
    for (const item of changed) update.run(item.status, now, item.id)
  }
  const issues = buildIssues(set, entries, opts.checkReferences !== false)
  return { configId, set, entries, issues, checkedAt: now }
}

// ---------- 保存绑定 ----------

function resolveBinding(db: Db, configId: string, input: FileBindingInput): {
  sourceRoot: string | null
  cadDirectory: string | null
  cadMainFile: string | null
  inventorDirectory: string | null
  inventorAssemblyFile: string | null
} {
  const prev = readSet(db, configId)
  const next = {
    sourceRoot: input.sourceRoot === undefined ? (prev?.sourceRoot ?? null) : cleanPath(input.sourceRoot),
    cadDirectory: input.cadDirectory === undefined ? (prev?.cadDirectory ?? null) : cleanPath(input.cadDirectory),
    cadMainFile: input.cadMainFile === undefined ? (prev?.cadMainFile ?? null) : cleanPath(input.cadMainFile),
    inventorDirectory:
      input.inventorDirectory === undefined ? (prev?.inventorDirectory ?? null) : cleanPath(input.inventorDirectory),
    inventorAssemblyFile:
      input.inventorAssemblyFile === undefined
        ? (prev?.inventorAssemblyFile ?? null)
        : cleanPath(input.inventorAssemblyFile)
  }

  const dirFields: Array<[string | null, string, string | null | undefined]> = [
    [next.sourceRoot, '原始资料根目录', input.sourceRoot],
    [next.cadDirectory, 'CAD 图纸目录', input.cadDirectory],
    [next.inventorDirectory, 'Inventor 模型目录', input.inventorDirectory]
  ]
  for (const [value, label, provided] of dirFields) {
    if (!value) continue
    requireAbsolute(value, label)
    if (provided !== undefined && !isDir(value)) {
      throw new AppError(`${label}不存在或无法访问：${value}`)
    }
  }
  const fileFields: Array<[string | null, string, string | null | undefined]> = [
    [next.cadMainFile, 'CAD 主图', input.cadMainFile],
    [next.inventorAssemblyFile, 'Inventor 装配主文件', input.inventorAssemblyFile]
  ]
  for (const [value, label, provided] of fileFields) {
    if (!value) continue
    requireAbsolute(value, label)
    if (provided !== undefined && !isFile(value)) {
      throw new AppError(`${label}不存在或无法访问：${value}`)
    }
  }
  return next
}

export function saveFileBinding(input: FileBindingInput): FileSetDetail {
  const db = getDb()
  assertConfigExists(db, input.configurationId)
  const run = db.transaction(() => {
    const prev = readSet(db, input.configurationId)
    const next = resolveBinding(db, input.configurationId, input)
    const changed =
      !prev ||
      prev.sourceRoot !== next.sourceRoot ||
      prev.cadDirectory !== next.cadDirectory ||
      prev.cadMainFile !== next.cadMainFile ||
      prev.inventorDirectory !== next.inventorDirectory ||
      prev.inventorAssemblyFile !== next.inventorAssemblyFile
    if (!changed) return
    const now = nowIso()
    const revisionId = (
      db.prepare('SELECT current_revision_id FROM tower_configurations WHERE id = ?').get(input.configurationId) as
        | { current_revision_id: string | null }
        | undefined
    )?.current_revision_id
    if (prev) {
      db.prepare(
        `UPDATE engineering_file_sets
         SET revision_id = ?, source_root = ?, cad_directory = ?, cad_main_file = ?,
             inventor_directory = ?, inventor_assembly_file = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        revisionId ?? null,
        next.sourceRoot,
        next.cadDirectory,
        next.cadMainFile,
        next.inventorDirectory,
        next.inventorAssemblyFile,
        now,
        prev.id
      )
    } else {
      db.prepare(
        `INSERT INTO engineering_file_sets (
           id, configuration_id, revision_id, cad_directory, cad_main_file,
           inventor_directory, inventor_assembly_file, source_root, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        randomUUID(),
        input.configurationId,
        revisionId ?? null,
        next.cadDirectory,
        next.cadMainFile,
        next.inventorDirectory,
        next.inventorAssemblyFile,
        next.sourceRoot,
        now,
        now
      )
    }
    // 绑定变化记入配置版本，历史版本仍保留旧的绑定快照
    bumpRevision(db, input.configurationId, '工程文件绑定变更')
  })
  run()
  return getFileSetDetail(input.configurationId)
}

// ---------- 只读扫描 ----------

interface ScannedFile {
  absolutePath: string
  relativePath: string
  fileName: string
  extension: string
  size: number
  modifiedAt: string
}

function walkFiles(root: string): ScannedFile[] {
  const out: ScannedFile[] = []
  const walk = (dir: string, relBase: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH) return
    let items
    try {
      items = readdirSync(dir, { withFileTypes: true })
    } catch {
      throw new AppError(`目录无法读取：${dir}。已保留原有索引，没有清空`)
    }
    items.sort((left, right) => left.name.localeCompare(right.name))
    for (const item of items) {
      if (item.name.startsWith('.')) continue
      const absolutePath = path.join(dir, item.name)
      const relativePath = relBase ? `${relBase}/${item.name}` : item.name
      if (item.isDirectory()) {
        walk(absolutePath, relativePath, depth + 1)
      } else if (item.isFile()) {
        if (out.length >= MAX_SCAN_FILES) {
          throw new AppError(`目录里的文件超过 ${MAX_SCAN_FILES} 个，请把工程文件整理到更小的目录后再扫描`)
        }
        let stat
        try {
          stat = statSync(absolutePath)
        } catch {
          continue
        }
        const dot = item.name.lastIndexOf('.')
        out.push({
          absolutePath,
          relativePath,
          fileName: item.name,
          extension: dot > 0 ? item.name.slice(dot + 1).toLowerCase() : '',
          size: stat.size,
          modifiedAt: stat.mtime.toISOString()
        })
      }
    }
  }
  walk(root, '', 0)
  return out
}

function roleOf(kind: 'cad' | 'inventor', file: ScannedFile, set: EngineeringFileSet): string {
  if (kind === 'cad') {
    if (set.cadMainFile && pathKey(set.cadMainFile) === pathKey(file.absolutePath)) return 'cad_main'
    return file.extension === 'dwg' || file.extension === 'dxf' ? 'cad' : 'other'
  }
  if (set.inventorAssemblyFile && pathKey(set.inventorAssemblyFile) === pathKey(file.absolutePath)) return 'iam'
  if (file.extension === 'iam') return 'iam'
  if (file.extension === 'ipt') return 'ipt'
  return 'other'
}

/**
 * 重新只读扫描已绑定的 CAD / Inventor 目录并刷新条目索引。
 * 任一已绑定目录不可访问或没有绑定任何目录时直接报错，不改动现有索引。
 */
export function scanFileSet(configId: string): FileSetDetail {
  const db = getDb()
  assertConfigExists(db, configId)
  const set = readSet(db, configId)
  if (!set) throw new AppError('还没有绑定工程文件目录，先到「工程资料库」绑定 CAD / Inventor 目录再扫描')

  const targets: Array<{ kind: 'cad' | 'inventor'; root: string; label: string }> = []
  if (set.cadDirectory) targets.push({ kind: 'cad', root: set.cadDirectory, label: 'CAD 图纸目录' })
  if (set.inventorDirectory) targets.push({ kind: 'inventor', root: set.inventorDirectory, label: 'Inventor 模型目录' })
  if (targets.length === 0) throw new AppError('还没有绑定 CAD 目录或 Inventor 目录，不能生成空索引')

  // 先把所有目录都检查、扫描完，再写库：中途失败不会留下半套索引
  const scanned = targets.map((target) => {
    if (!isDir(target.root)) {
      throw new AppError(`${target.label}不存在或无法访问：${target.root}。已保留原有索引，没有清空`)
    }
    return { kind: target.kind, root: target.root, files: walkFiles(target.root), label: target.label }
  })

  const run = db.transaction(() => {
    const existing = listEntries(db, set.id)
    const byPath = new Map(existing.map((entry) => [pathKey(entry.absolutePath), entry]))
    const now = nowIso()
    const del = db.prepare('DELETE FROM engineering_file_entries WHERE file_set_id = ? AND relative_path LIKE ?')
    const insert = db.prepare(
      `INSERT INTO engineering_file_entries (
         id, file_set_id, relative_path, absolute_path, file_name, file_extension, file_role,
         file_size, modified_at, file_hash, exists_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'exists', ?, ?)`
    )
    for (const scan of scanned) {
      del.run(set.id, `${scan.kind}/%`)
      for (const file of scan.files) {
        const previous = byPath.get(pathKey(file.absolutePath))
        // 同一个文件（大小与修改时间未变）沿用之前的哈希；不主动计算新哈希（按需）
        const hash =
          previous && previous.fileSize === file.size && previous.modifiedAt === file.modifiedAt
            ? previous.fileHash
            : null
        insert.run(
          randomUUID(),
          set.id,
          `${scan.kind}/${file.relativePath}`,
          file.absolutePath,
          file.fileName,
          file.extension || null,
          roleOf(scan.kind, file, set),
          file.size,
          file.modifiedAt,
          hash,
          now,
          now
        )
      }
    }
  })
  run()
  return getFileSetDetail(configId)
}

/** 打开文件/文件夹前的路径校验：必须绝对路径且存在 */
export function assertExistingPath(absPath: string, kind: 'file' | 'folder'): string {
  const target = cleanPath(absPath)
  if (!target) throw new AppError('路径不能为空')
  requireAbsolute(target, '路径')
  const ok = kind === 'file' ? isFile(target) : isDir(target) || existsSync(target)
  if (!ok) throw new AppError(`文件不存在或无法访问：${target}`)
  return target
}