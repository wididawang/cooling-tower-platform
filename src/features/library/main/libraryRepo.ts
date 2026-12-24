import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type {
  AddLibraryFileVersionInput,
  ConfigurationBoundFolder,
  DeleteFolderResult,
  LibraryFile,
  LibraryFileContentState,
  LibraryFileContentStatus,
  LibraryFileVersion,
  LibraryFolder,
  LibraryFolderSummary,
  LibraryImportDuplicate,
  LibrarySearchFilesInput,
  ProjectLibraryBinding,
  RegisterLibraryFileInput,
  RegisterLibraryFileResult
} from '../types'

/**
 * 资料库元数据仓库（SQLite）：
 * - 文件夹支持多级父子、软删除、移动时防环；
 * - 删除非空文件夹必须显式传 confirmNonEmpty=true，并把内部资料数量返回给调用方展示；
 * - 文件名称与 storage_key 分离，storage_key 只保存受管目录内的相对路径；
 * - 新文件/新版本会同步写入 library_file_versions，并把解析状态重置为 pending；
 * - 解析任务状态持久化在 library_file_contents，并按文件版本绑定；
 * - 所有文件删除均为软删除，不物理删除磁盘文件或旧版本。
 *
 * 注意：project_library_bindings.project_id 实际存的是 tower_configurations.id；
 * 本文件所有关联方法都按配置 ID（tower_configurations.id）读写，不存在独立 projects 表。
 */

type Db = ReturnType<typeof getDb>

function nowIso(): string {
  return new Date().toISOString()
}

interface FolderRow {
  id: string
  parent_id: string | null
  name: string
  created_at: string
  updated_at: string
  deleted_at: string | null
}

interface FileRow {
  id: string
  folder_id: string
  name: string
  extension: string | null
  mime_type: string | null
  file_size: number
  checksum: string
  storage_key: string
  created_at: string
  updated_at: string
  deleted_at: string | null
  parse_status?: string | null
  parse_error?: string | null
}

interface VersionRow {
  id: string
  file_id: string
  version_number: number
  checksum: string
  storage_key: string
  file_size: number
  created_at: string
}

interface ContentRow {
  file_id: string
  file_version_id: string | null
  version_number: number
  checksum: string
  status: string
  parser: string | null
  derived_key: string | null
  char_count: number | null
  error_message: string | null
  attempt_count: number
  started_at: string | null
  completed_at: string | null
  parsed_at: string | null
  updated_at: string
}

const FILE_SELECT = `
  SELECT f.*, COALESCE(c.status, 'pending') AS parse_status, c.error_message AS parse_error
  FROM library_files f
  LEFT JOIN library_file_contents c ON c.file_id = f.id
`

function normalizeStatus(raw: string | null | undefined): LibraryFileContentStatus {
  if (
    raw === 'pending' ||
    raw === 'processing' ||
    raw === 'completed' ||
    raw === 'failed' ||
    raw === 'unsupported'
  ) {
    return raw
  }
  if (raw === 'ready') return 'completed'
  return 'pending'
}

function mapFolder(row: FolderRow): LibraryFolder {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at
  }
}

function mapFile(row: FileRow): LibraryFile {
  return {
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    extension: row.extension,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    checksum: row.checksum,
    storageKey: row.storage_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    parseStatus: normalizeStatus(row.parse_status),
    parseError: row.parse_error ?? null
  }
}

function mapVersion(row: VersionRow): LibraryFileVersion {
  return {
    id: row.id,
    fileId: row.file_id,
    versionNumber: Number(row.version_number),
    checksum: row.checksum,
    storageKey: row.storage_key,
    fileSize: Number(row.file_size),
    createdAt: row.created_at
  }
}

function mapContent(row: ContentRow): LibraryFileContentState {
  return {
    fileId: row.file_id,
    fileVersionId: row.file_version_id,
    versionNumber: Number(row.version_number ?? 1),
    checksum: row.checksum,
    status: normalizeStatus(row.status),
    parser: row.parser,
    derivedKey: row.derived_key,
    charCount: row.char_count === null ? null : Number(row.char_count),
    errorMessage: row.error_message,
    attemptCount: Number(row.attempt_count ?? 0),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    parsedAt: row.parsed_at,
    updatedAt: row.updated_at
  }
}

// ---------- 文件夹 ----------

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) < 32) return true
  }
  return false
}

function cleanFolderName(raw: string): string {
  const name = (raw ?? '').trim()
  if (!name) throw new AppError('文件夹名称不能为空')
  if (name.length > 120) throw new AppError('文件夹名称不能超过 120 个字符')
  if (name === '.' || name === '..' || /[\\/]/.test(name)) throw new AppError('文件夹名称不能包含斜杠，也不能是 . 或 ..')
  if (hasControlChars(name)) throw new AppError('文件夹名称包含非法控制字符')
  return name
}

function cleanParentId(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim()
  return text || null
}

function findFolderRow(db: Db, folderId: string, includeDeleted = false): FolderRow | undefined {
  const sql = includeDeleted
    ? 'SELECT * FROM library_folders WHERE id = ?'
    : 'SELECT * FROM library_folders WHERE id = ? AND deleted_at IS NULL'
  return db.prepare(sql).get(folderId) as FolderRow | undefined
}

function requireActiveFolder(db: Db, folderId: string): FolderRow {
  const row = findFolderRow(db, folderId)
  if (!row) throw new AppError('文件夹不存在或已删除')
  return row
}

function findSiblingWithName(db: Db, parentId: string | null, name: string, excludeId?: string): FolderRow | undefined {
  const rows = db
    .prepare(
      `SELECT * FROM library_folders
       WHERE deleted_at IS NULL
         AND lower(name) = lower(?)
         AND ((parent_id IS NULL AND ? IS NULL) OR parent_id = ?)`
    )
    .all(name, parentId, parentId) as FolderRow[]
  return rows.find((row) => row.id !== excludeId)
}

function folderSubtreeIds(db: Db, folderId: string): string[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE subtree(id) AS (
         SELECT id FROM library_folders WHERE id = ? AND deleted_at IS NULL
         UNION ALL
         SELECT f.id FROM library_folders f
         JOIN subtree s ON f.parent_id = s.id
         WHERE f.deleted_at IS NULL
       )
       SELECT id FROM subtree`
    )
    .all(folderId) as { id: string }[]
  return rows.map((row) => row.id)
}

export function getFolder(folderId: string): LibraryFolder {
  return mapFolder(requireActiveFolder(getDb(), folderId))
}

export function listFolders(): LibraryFolder[] {
  const rows = getDb()
    .prepare('SELECT * FROM library_folders WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE, created_at')
    .all() as FolderRow[]
  return rows.map(mapFolder)
}

/** 目录树展示用：所有有效文件夹 + 直属/含子目录文件数（只做一次分组计数，再在内存里汇总） */
export function listFolderSummaries(): LibraryFolderSummary[] {
  const db = getDb()
  const folders = listFolders()
  const countRows = db
    .prepare('SELECT folder_id, COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL GROUP BY folder_id')
    .all() as { folder_id: string; n: number }[]
  const directCounts = new Map<string, number>()
  for (const row of countRows) directCounts.set(row.folder_id, Number(row.n))

  const childrenByParent = new Map<string, LibraryFolder[]>()
  for (const folder of folders) {
    if (!folder.parentId) continue
    const list = childrenByParent.get(folder.parentId) ?? []
    list.push(folder)
    childrenByParent.set(folder.parentId, list)
  }
  const totalByFolder = new Map<string, number>()
  const computeTotal = (folderId: string): number => {
    const cached = totalByFolder.get(folderId)
    if (cached !== undefined) return cached
    let total = directCounts.get(folderId) ?? 0
    for (const child of childrenByParent.get(folderId) ?? []) total += computeTotal(child.id)
    totalByFolder.set(folderId, total)
    return total
  }
  return folders.map((folder) => ({
    ...folder,
    directFileCount: directCounts.get(folder.id) ?? 0,
    totalFileCount: computeTotal(folder.id)
  }))
}

/**
 * 文件夹最大层级（顶层为第 1 级）：防止无限制嵌套导致目录树递归与界面异常。
 * 第 11 阶段由 10 调为 12：旧资料库整夹导入时导入根文件夹占 1 级，原目录最深 10 级 → 最深 11 级。
 */
export const MAX_LIBRARY_FOLDER_DEPTH = 12

/** 某个父文件夹所在的层级（顶层文件夹的 parentId 为 null，返回 0） */
function folderAncestorDepth(db: Db, parentId: string | null): number {
  let depth = 0
  let current = parentId
  const seen = new Set<string>()
  while (current && !seen.has(current)) {
    seen.add(current)
    const row = findFolderRow(db, current)
    if (!row) break
    depth += 1
    current = row.parent_id
  }
  return depth
}

/** 以 folderId 为根的子树高度（自身算 1 级） */
function folderSubtreeHeight(db: Db, folderId: string): number {
  const rows = db
    .prepare('SELECT id, parent_id FROM library_folders WHERE deleted_at IS NULL')
    .all() as unknown as Array<{ id: string; parent_id: string | null }>
  const children = new Map<string, string[]>()
  for (const row of rows) {
    if (!row.parent_id) continue
    const list = children.get(row.parent_id) ?? []
    list.push(row.id)
    children.set(row.parent_id, list)
  }
  const height = (id: string): number => {
    const kids = children.get(id) ?? []
    let deepest = 0
    for (const kid of kids) deepest = Math.max(deepest, height(kid))
    return deepest + 1
  }
  return height(folderId)
}

export function createFolder(input: { name: string; parentId?: string | null }): LibraryFolder {
  const db = getDb()
  const name = cleanFolderName(input.name)
  const parentId = cleanParentId(input.parentId)
  if (parentId) {
    requireActiveFolder(db, parentId)
    if (folderAncestorDepth(db, parentId) >= MAX_LIBRARY_FOLDER_DEPTH) {
      throw new AppError(`文件夹层级不能超过 ${MAX_LIBRARY_FOLDER_DEPTH} 级，请在上级目录下整理`)
    }
  }
  if (findSiblingWithName(db, parentId, name)) throw new AppError(`同一目录下已经有同名文件夹「${name}」`)
  const id = randomUUID()
  const now = nowIso()
  db.prepare(
    `INSERT INTO library_folders (id, parent_id, name, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(id, parentId, name, now, now)
  return getFolder(id)
}

export function renameFolder(folderId: string, rawName: string): LibraryFolder {
  const db = getDb()
  const row = requireActiveFolder(db, folderId)
  const name = cleanFolderName(rawName)
  if (findSiblingWithName(db, row.parent_id, name, folderId)) {
    throw new AppError(`同一目录下已经有同名文件夹「${name}」`)
  }
  db.prepare('UPDATE library_folders SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), folderId)
  return getFolder(folderId)
}

export function moveFolder(folderId: string, rawParentId: string | null | undefined): LibraryFolder {
  const db = getDb()
  const row = requireActiveFolder(db, folderId)
  const parentId = cleanParentId(rawParentId)
  if (parentId === folderId) throw new AppError('不能把文件夹移动到它自己下面')
  if (parentId) {
    requireActiveFolder(db, parentId)
    if (folderSubtreeIds(db, folderId).includes(parentId)) {
      throw new AppError('不能把文件夹移动到它自己的子文件夹里')
    }
    if (folderAncestorDepth(db, parentId) + folderSubtreeHeight(db, folderId) > MAX_LIBRARY_FOLDER_DEPTH) {
      throw new AppError(`移动后文件夹层级会超过 ${MAX_LIBRARY_FOLDER_DEPTH} 级，请选择更浅的目标位置`)
    }
  }
  if (row.parent_id === parentId) return mapFolder(row)
  if (findSiblingWithName(db, parentId, row.name, folderId)) {
    throw new AppError(`目标目录下已经有同名文件夹「${row.name}」`)
  }
  db.prepare('UPDATE library_folders SET parent_id = ?, updated_at = ? WHERE id = ?').run(parentId, nowIso(), folderId)
  return getFolder(folderId)
}

export function countFolderFiles(folderId: string, opts: { includeSubfolders?: boolean } = {}): number {
  const db = getDb()
  requireActiveFolder(db, folderId)
  if (!opts.includeSubfolders) {
    const row = db
      .prepare('SELECT COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL AND folder_id = ?')
      .get(folderId) as { n: number }
    return Number(row.n)
  }
  const ids = folderSubtreeIds(db, folderId)
  if (ids.length === 0) return 0
  const placeholders = ids.map(() => '?').join(', ')
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL AND folder_id IN (${placeholders})`)
    .get(...ids) as { n: number }
  return Number(row.n)
}

/**
 * 删除文件夹（软删除子文件夹及其中的文件记录，不删磁盘原始文件，也不动用户来源文件）。
 * 非空文件夹必须带 confirmNonEmpty=true；否则抛出带资料数量的错误，由界面二次确认后再调用。
 */
export function deleteFolder(folderId: string, opts: { confirmNonEmpty?: boolean } = {}): DeleteFolderResult {
  const db = getDb()
  const folder = requireActiveFolder(db, folderId)
  const ids = folderSubtreeIds(db, folderId)
  const placeholders = ids.map(() => '?').join(', ')
  const countRow = db
    .prepare(`SELECT COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL AND folder_id IN (${placeholders})`)
    .get(...ids) as { n: number }
  const fileCount = Number(countRow.n)
  if (fileCount > 0 && !opts.confirmNonEmpty) {
    throw new AppError(`文件夹「${folder.name}」内还有 ${fileCount} 个资料，确认删除会同时移除这些资料的记录，请二次确认`)
  }
  const now = nowIso()
  const run = db.transaction(() => {
    db.prepare(
      `UPDATE library_files SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL AND folder_id IN (${placeholders})`
    ).run(now, now, ...ids)
    db.prepare(
      `UPDATE library_folders SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL AND id IN (${placeholders})`
    ).run(now, now, ...ids)
  })
  run()
  return { deletedFolderIds: ids, deletedFileCount: fileCount }
}

// ---------- 配置关联资料库文件夹（project_library_bindings） ----------

interface BindingRow {
  id: string
  project_id: string
  folder_id: string
  include_subfolders: number
  created_at: string
}

/** 主进程内部查询结果：含受管 storage_key，只能在 main 进程内使用，不能直接返回给 Renderer */
export interface ConfigurationLibraryFileRecord {
  fileId: string
  name: string
  extension: string | null
  mimeType: string | null
  fileSize: number
  versionId: string
  versionNumber: number
  checksum: string
  storageKey: string
  folderId: string
  folderName: string
  folderPath: string
  parseStatus: LibraryFileContentStatus
  parseError: string | null
  derivedKey: string | null
}

interface ConfigurationLibraryFileRow {
  id: string
  name: string
  extension: string | null
  mime_type: string | null
  folder_id: string
  folder_name: string
  version_id: string
  version_number: number
  version_checksum: string
  version_storage_key: string
  version_file_size: number
  parse_status: string | null
  parse_error: string | null
  content_file_version_id: string | null
  content_checksum: string | null
  derived_key: string | null
}

function mapBinding(row: BindingRow): ProjectLibraryBinding {
  return {
    id: row.id,
    projectId: row.project_id,
    folderId: row.folder_id,
    includeSubfolders: row.include_subfolders === 1,
    createdAt: row.created_at
  }
}

/** project_library_bindings.project_id 对应 tower_configurations.id；写入/查询前必须确认配置真实存在 */
function requireExistingConfiguration(db: Db, rawConfigurationId: string): string {
  const configurationId = (rawConfigurationId ?? '').trim()
  if (!configurationId) throw new AppError('配置 ID 不能为空')
  const row = db.prepare('SELECT id FROM tower_configurations WHERE id = ?').get(configurationId) as
    | { id: string }
    | undefined
  if (!row) throw new AppError('配置不存在')
  return row.id
}

function buildFolderPathMap(db: Db): Map<string, string> {
  const rows = db.prepare('SELECT * FROM library_folders').all() as unknown as FolderRow[]
  const byId = new Map(rows.map((row) => [row.id, row]))
  const pathById = new Map<string, string>()
  const resolvePath = (folderId: string): string => {
    const cached = pathById.get(folderId)
    if (cached !== undefined) return cached
    const segments: string[] = []
    const seen = new Set<string>()
    let current = byId.get(folderId)
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      segments.unshift(current.name)
      current = current.parent_id ? byId.get(current.parent_id) : undefined
    }
    const label = segments.join(' / ')
    pathById.set(folderId, label)
    return label
  }
  for (const row of rows) resolvePath(row.id)
  return pathById
}

/** 查询配置的原始关联记录（包含已软删除文件夹的关联，便于调用方显式处理或显示失效状态） */
export function listBindingsByConfigurationId(configurationId: string): ProjectLibraryBinding[] {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  const rows = db
    .prepare('SELECT * FROM project_library_bindings WHERE project_id = ? ORDER BY created_at, id')
    .all(configId) as unknown as BindingRow[]
  return rows.map(mapBinding)
}

/** 配置已关联的文件夹列表（带当前目录路径、有效资料数量；已软删除的目录标记 folderDeleted=true 且数量为 0） */
export function listBoundFolders(configurationId: string): ConfigurationBoundFolder[] {
  const db = getDb()
  const bindings = listBindingsByConfigurationId(configurationId)
  const pathById = buildFolderPathMap(db)
  const allFolders = new Map(
    (db.prepare('SELECT * FROM library_folders').all() as unknown as FolderRow[]).map((row) => [row.id, row])
  )
  const result = bindings.map((binding) => {
    const folder = allFolders.get(binding.folderId)
    const folderDeleted = !folder || folder.deleted_at !== null
    let activeFileCount = 0
    if (!folderDeleted) {
      const folderIds = binding.includeSubfolders ? folderSubtreeIds(db, binding.folderId) : [binding.folderId]
      if (folderIds.length > 0) {
        const placeholders = folderIds.map(() => '?').join(', ')
        const countRow = db
          .prepare(`SELECT COUNT(*) AS n FROM library_files WHERE deleted_at IS NULL AND folder_id IN (${placeholders})`)
          .get(...folderIds) as { n: number }
        activeFileCount = Number(countRow.n)
      }
    }
    return {
      id: binding.id,
      configurationId: binding.projectId,
      folderId: binding.folderId,
      includeSubfolders: binding.includeSubfolders,
      createdAt: binding.createdAt,
      folderName: folder?.name ?? '未知文件夹',
      folderPath: pathById.get(binding.folderId) ?? folder?.name ?? '未知文件夹',
      folderDeleted,
      activeFileCount
    }
  })
  return result.sort(
    (left, right) => left.folderPath.localeCompare(right.folderPath, 'zh-Hans-CN') || left.folderId.localeCompare(right.folderId)
  )
}

/** 添加配置与文件夹的关联；配置/文件夹必须真实存在且未删除；同一配置重复关联同一文件夹会被拒绝 */
export function addFolderBinding(
  configurationId: string,
  folderId: string,
  options: { includeSubfolders?: boolean } = {}
): ProjectLibraryBinding {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  const targetFolderId = (folderId ?? '').trim()
  if (!targetFolderId) throw new AppError('文件夹 ID 不能为空')
  const run = db.transaction((): ProjectLibraryBinding => {
    requireActiveFolder(db, targetFolderId)
    const existing = db
      .prepare('SELECT id FROM project_library_bindings WHERE project_id = ? AND folder_id = ?')
      .get(configId, targetFolderId) as { id: string } | undefined
    if (existing) throw new AppError('该配置已经关联此文件夹，不能重复关联')
    const id = randomUUID()
    const now = nowIso()
    const includeSubfolders = options.includeSubfolders === false ? 0 : 1
    db.prepare(
      `INSERT INTO project_library_bindings (id, project_id, folder_id, include_subfolders, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, configId, targetFolderId, includeSubfolders, now)
    return {
      id,
      projectId: configId,
      folderId: targetFolderId,
      includeSubfolders: includeSubfolders === 1,
      createdAt: now
    }
  })
  return run()
}

/** 移除配置与文件夹的关联：只删除关联记录，不删除文件夹和资料 */
export function removeFolderBinding(configurationId: string, folderId: string): void {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  const targetFolderId = (folderId ?? '').trim()
  if (!targetFolderId) throw new AppError('文件夹 ID 不能为空')
  db.prepare('DELETE FROM project_library_bindings WHERE project_id = ? AND folder_id = ?').run(configId, targetFolderId)
}

/** 设置某个已关联文件夹是否包含子目录：只改关联选项，不删除文件夹和资料，也不改动其他关联 */
export function updateFolderBindingOptions(
  configurationId: string,
  folderId: string,
  options: { includeSubfolders: boolean }
): ProjectLibraryBinding {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  const targetFolderId = (folderId ?? '').trim()
  if (!targetFolderId) throw new AppError('文件夹 ID 不能为空')
  if (typeof options?.includeSubfolders !== 'boolean') throw new AppError('是否包含子目录参数不合法')
  const run = db.transaction((): ProjectLibraryBinding => {
    requireActiveFolder(db, targetFolderId)
    const existing = db
      .prepare('SELECT * FROM project_library_bindings WHERE project_id = ? AND folder_id = ?')
      .get(configId, targetFolderId) as unknown as BindingRow | undefined
    if (!existing) throw new AppError('该配置尚未关联此文件夹')
    db.prepare('UPDATE project_library_bindings SET include_subfolders = ? WHERE project_id = ? AND folder_id = ?').run(
      options.includeSubfolders ? 1 : 0,
      configId,
      targetFolderId
    )
    return {
      ...mapBinding(existing),
      includeSubfolders: options.includeSubfolders
    }
  })
  return run()
}

/**
 * 批量替换配置的关联文件夹（事务保存）：
 * - 配置真实存在、所有文件夹都必须存在且未软删除，否则整批回滚；
 * - folderIds 中有重复项直接拒绝；
 * - 传空数组表示清空该配置的关联；
 * - 已关联文件夹未显式指定 includeSubfolders 时保留原有子目录选项；新关联文件夹默认包含子目录；
 * - includeSubfoldersByFolder 可按文件夹单独覆盖子目录选项（用于保存页面保留每个文件夹的设置）。
 */
export function replaceFolderBindings(
  configurationId: string,
  folderIds: string[],
  options: {
    includeSubfolders?: boolean
    includeSubfoldersByFolder?: Record<string, boolean>
    maxFolders?: number
  } = {}
): ProjectLibraryBinding[] {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  if (!Array.isArray(folderIds)) throw new AppError('关联文件夹列表格式不正确')
  const ids = folderIds.map((item) => (typeof item === 'string' ? item.trim() : ''))
  if (ids.some((id) => !id)) throw new AppError('关联文件夹 ID 不能为空')
  const uniqueIds = new Set(ids)
  if (uniqueIds.size !== ids.length) throw new AppError('关联文件夹列表不能包含重复文件夹')
  const limit = options.maxFolders ?? 200
  if (ids.length > limit) throw new AppError(`关联文件夹数量不能超过 ${limit} 个`)
  const perFolder = options.includeSubfoldersByFolder
  if (perFolder !== undefined) {
    if (!perFolder || typeof perFolder !== 'object' || Array.isArray(perFolder)) {
      throw new AppError('文件夹子目录选项格式不正确')
    }
    for (const [key, value] of Object.entries(perFolder)) {
      if (!key.trim() || key.length > 80) throw new AppError('文件夹子目录选项中的文件夹 ID 不合法')
      if (typeof value !== 'boolean') throw new AppError('文件夹子目录选项不合法')
    }
  }
  const globalExplicit = typeof options.includeSubfolders === 'boolean' ? options.includeSubfolders : undefined
  const defaultInclude = options.includeSubfolders === false ? 0 : 1
  const run = db.transaction(() => {
    requireExistingConfiguration(db, configId)
    for (const folderId of ids) requireActiveFolder(db, folderId)
    const existingRows = db
      .prepare('SELECT folder_id, include_subfolders, created_at FROM project_library_bindings WHERE project_id = ?')
      .all(configId) as { folder_id: string; include_subfolders: number; created_at: string }[]
    const existingByFolder = new Map(existingRows.map((row) => [row.folder_id, row]))
    db.prepare('DELETE FROM project_library_bindings WHERE project_id = ?').run(configId)
    const insert = db.prepare(
      `INSERT INTO project_library_bindings (id, project_id, folder_id, include_subfolders, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    const now = nowIso()
    for (const folderId of ids) {
      const existing = existingByFolder.get(folderId)
      let includeSubfolders: number
      if (perFolder && Object.prototype.hasOwnProperty.call(perFolder, folderId)) {
        includeSubfolders = perFolder[folderId] ? 1 : 0
      } else if (globalExplicit !== undefined) {
        includeSubfolders = globalExplicit ? 1 : 0
      } else if (existing) {
        includeSubfolders = existing.include_subfolders ? 1 : 0
      } else {
        includeSubfolders = defaultInclude
      }
      insert.run(randomUUID(), configId, folderId, includeSubfolders, existing?.created_at ?? now)
    }
  })
  run()
  return listBindingsByConfigurationId(configId)
}

function contentMatchesVersion(row: ConfigurationLibraryFileRow): boolean {
  return (
    row.content_file_version_id !== null &&
    row.content_file_version_id === row.version_id &&
    row.content_checksum === row.version_checksum
  )
}

/**
 * 查询配置关联文件夹（含所有有效子目录）内的有效资料：
 * - 递归范围按当前目录关系实时计算：父目录移动、新建子目录、导入新文件都会自动反映；
 * - project_library_bindings.project_id = tower_configurations.id；
 * - 排除软删除文件夹、软删除文件、没有有效版本的资料；当前版本解析状态绑定到当前版本；
 * - 多个关联文件夹范围重叠时，结果按文件去重；
 * - 返回的 storageKey/derivedKey 只供主进程 libraryService 校验与安全读取，禁止直接返回给 Renderer。
 */
export function listFilesByConfigurationId(configurationId: string): ConfigurationLibraryFileRecord[] {
  const db = getDb()
  const configId = requireExistingConfiguration(db, configurationId)
  const bindings = listBindingsByConfigurationId(configId)
  const folderIds = new Set<string>()
  for (const binding of bindings) {
    if (!findFolderRow(db, binding.folderId, false)) continue
    const ids = binding.includeSubfolders ? folderSubtreeIds(db, binding.folderId) : [binding.folderId]
    for (const id of ids) folderIds.add(id)
  }
  if (folderIds.size === 0) return []
  const placeholders = [...folderIds].map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT f.id, f.name, f.extension, f.mime_type, f.folder_id,
              fo.name AS folder_name,
              v.id AS version_id, v.version_number, v.checksum AS version_checksum,
              v.storage_key AS version_storage_key, v.file_size AS version_file_size,
              c.status AS parse_status, c.error_message AS parse_error,
              c.file_version_id AS content_file_version_id, c.checksum AS content_checksum,
              c.derived_key AS derived_key
       FROM library_files f
       JOIN library_folders fo ON fo.id = f.folder_id AND fo.deleted_at IS NULL
       JOIN library_file_versions v ON v.id = (
         SELECT v2.id FROM library_file_versions v2
         WHERE v2.file_id = f.id
         ORDER BY v2.version_number DESC
         LIMIT 1
       )
       LEFT JOIN library_file_contents c ON c.file_id = f.id
       WHERE f.deleted_at IS NULL AND f.folder_id IN (${placeholders})`
    )
    .all(...folderIds) as unknown as ConfigurationLibraryFileRow[]
  const pathById = buildFolderPathMap(db)
  const result = rows.map((row): ConfigurationLibraryFileRecord => {
    const matched = contentMatchesVersion(row)
    const parseStatus = matched ? normalizeStatus(row.parse_status) : 'pending'
    const parseError = matched ? row.parse_error ?? null : null
    return {
      fileId: row.id,
      name: row.name,
      extension: row.extension,
      mimeType: row.mime_type,
      fileSize: Number(row.version_file_size),
      versionId: row.version_id,
      versionNumber: Number(row.version_number),
      checksum: row.version_checksum,
      storageKey: row.version_storage_key,
      folderId: row.folder_id,
      folderName: row.folder_name,
      folderPath: pathById.get(row.folder_id) ?? row.folder_name,
      parseStatus,
      parseError,
      derivedKey: matched && parseStatus === 'completed' ? row.derived_key : null
    }
  })
  result.sort(
    (left, right) =>
      left.folderPath.localeCompare(right.folderPath, 'zh-Hans-CN') ||
      left.name.localeCompare(right.name, 'zh-Hans-CN') ||
      left.fileId.localeCompare(right.fileId)
  )
  return result
}

// ---------- 文件 ----------

function cleanFileName(raw: string): string {
  const name = (raw ?? '').trim()
  if (!name) throw new AppError('文件名称不能为空')
  if (name.length > 255) throw new AppError('文件名称不能超过 255 个字符')
  if (/[\\/]/.test(name)) throw new AppError('文件名称不能包含斜杠')
  if (name === '.' || name === '..') throw new AppError('文件名称不合法')
  if (hasControlChars(name)) throw new AppError('文件名称包含非法控制字符')
  return name
}

function activeFileNameExists(db: Db, folderId: string, name: string, excludeId?: string): boolean {
  const rows = db
    .prepare(
      `SELECT id FROM library_files
       WHERE deleted_at IS NULL AND folder_id = ? AND lower(name) = lower(?)`
    )
    .all(folderId, name) as { id: string }[]
  return rows.some((row) => row.id !== excludeId)
}

/** 同目录重名时自动加 (1)、(2)…，文件实际存储名由 fileId/version 决定，不受影响 */
function uniqueFileName(db: Db, folderId: string, desiredName: string): string {
  if (!activeFileNameExists(db, folderId, desiredName)) return desiredName
  const dot = desiredName.lastIndexOf('.')
  const base = dot > 0 ? desiredName.slice(0, dot) : desiredName
  const suffix = dot > 0 ? desiredName.slice(dot) : ''
  for (let index = 1; index <= 9999; index += 1) {
    const candidate = `${base} (${index})${suffix}`
    if (!activeFileNameExists(db, folderId, candidate)) return candidate
  }
  throw new AppError('同一目录下同名文件过多，请先整理文件夹')
}

function fileSelectByIdSql(includeDeleted: boolean): string {
  return `${FILE_SELECT} WHERE f.id = ?${includeDeleted ? '' : ' AND f.deleted_at IS NULL'}`
}

function readFileRow(db: Db, fileId: string, includeDeleted = false): FileRow | undefined {
  return db.prepare(fileSelectByIdSql(includeDeleted)).get(fileId) as FileRow | undefined
}

function requireActiveFileRow(db: Db, fileId: string): FileRow {
  const row = readFileRow(db, fileId)
  if (!row) throw new AppError('资料库文件不存在或已删除')
  return row
}

function requireDeletedOrActiveFile(db: Db, fileId: string): LibraryFile {
  const row = readFileRow(db, fileId, true)
  if (!row) throw new AppError('资料库文件不存在')
  return mapFile(row)
}

function readContentRow(db: Db, fileId: string): ContentRow | undefined {
  return db.prepare('SELECT * FROM library_file_contents WHERE file_id = ?').get(fileId) as ContentRow | undefined
}

/** 落库导入文件：文件 + V1 版本 + 待解析状态（绑定 V1）在同一事务中写入 */
export function registerImportedFile(input: RegisterLibraryFileInput): RegisterLibraryFileResult {
  const db = getDb()
  const folder = requireActiveFolder(db, input.folderId)
  const desiredName = cleanFileName(input.name)
  if (!Number.isInteger(input.fileSize) || input.fileSize < 0) throw new AppError('文件大小不合法')
  if (!input.checksum || !input.storageKey) throw new AppError('文件校验信息不完整')

  const run = db.transaction(() => {
    const name = uniqueFileName(db, folder.id, desiredName)
    const now = nowIso()
    const versionId = randomUUID()
    db.prepare(
      `INSERT INTO library_files (
         id, folder_id, name, extension, mime_type, file_size, checksum, storage_key,
         created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(
      input.fileId,
      folder.id,
      name,
      input.extension,
      input.mimeType,
      input.fileSize,
      input.checksum,
      input.storageKey,
      now,
      now
    )
    db.prepare(
      `INSERT INTO library_file_versions (
         id, file_id, version_number, checksum, storage_key, file_size, created_at
       ) VALUES (?, ?, 1, ?, ?, ?, ?)`
    ).run(versionId, input.fileId, input.checksum, input.storageKey, input.fileSize, now)
    db.prepare(
      `INSERT INTO library_file_contents (
         file_id, file_version_id, version_number, checksum, status, parser, derived_key,
         char_count, error_message, attempt_count, started_at, completed_at, parsed_at, updated_at
       ) VALUES (?, ?, 1, ?, 'pending', NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, ?)`
    ).run(input.fileId, versionId, input.checksum, now)
  })
  run()

  const file = getLibraryFile(input.fileId)
  const version = getLibraryFileVersions(input.fileId).find((item) => item.versionNumber === 1)
  const content = getLibraryFileContentState(input.fileId)
  if (!version || !content) throw new AppError('资料库文件记录写入不完整')
  return { file, version, content }
}

export function getLibraryFile(fileId: string): LibraryFile {
  return mapFile(requireActiveFileRow(getDb(), fileId))
}

export function listLibraryFiles(folderId: string, opts: { includeSubfolders?: boolean } = {}): LibraryFile[] {
  const db = getDb()
  requireActiveFolder(db, folderId)
  const ids = opts.includeSubfolders ? folderSubtreeIds(db, folderId) : [folderId]
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `${FILE_SELECT}
       WHERE f.deleted_at IS NULL AND f.folder_id IN (${placeholders})
       ORDER BY lower(f.name), f.created_at`
    )
    .all(...ids) as FileRow[]
  return rows.map(mapFile)
}

/** 根视图 / 全局列表：返回全部有效文件夹下的有效文件 */
export function listAllLibraryFiles(): LibraryFile[] {
  const rows = getDb()
    .prepare(`${FILE_SELECT} WHERE f.deleted_at IS NULL ORDER BY lower(f.name), f.created_at`)
    .all() as FileRow[]
  return rows.map(mapFile)
}

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

/** 数据库层搜索：按当前范围（全部资料或指定文件夹）+ 文件名 + 文件类型过滤 */
export function searchLibraryFiles(input: LibrarySearchFilesInput = {}): LibraryFile[] {
  const db = getDb()
  const folderId = input.folderId?.trim() || null
  if (folderId) requireActiveFolder(db, folderId)
  const where: string[] = ['f.deleted_at IS NULL']
  const params: unknown[] = []
  if (folderId) {
    where.push('f.folder_id = ?')
    params.push(folderId)
  }
  const keyword = (input.keyword ?? '').trim()
  if (keyword) {
    where.push("f.name LIKE ? ESCAPE '\\'")
    params.push(likeTerm(keyword))
  }
  const extension = (input.extension ?? '').trim().toLowerCase()
  if (extension && extension !== 'all') {
    if (extension === '__none__') {
      where.push("(f.extension IS NULL OR TRIM(f.extension) = '')")
    } else {
      where.push('lower(COALESCE(f.extension, \'\')) = ?')
      params.push(extension.replace(/^\./, ''))
    }
  }
  const rows = db
    .prepare(`${FILE_SELECT} WHERE ${where.join(' AND ')} ORDER BY lower(f.name), f.created_at`)
    .all(...params) as FileRow[]
  return rows.map(mapFile)
}

export function getLibraryFileVersions(fileId: string): LibraryFileVersion[] {
  const db = getDb()
  requireActiveFileRow(db, fileId)
  const rows = db
    .prepare('SELECT * FROM library_file_versions WHERE file_id = ? ORDER BY version_number DESC')
    .all(fileId) as VersionRow[]
  return rows.map(mapVersion)
}

export function getLibraryFileContentState(fileId: string): LibraryFileContentState {
  const db = getDb()
  requireActiveFileRow(db, fileId)
  const row = readContentRow(db, fileId)
  if (!row) throw new AppError('资料库文件缺少解析状态记录')
  return mapContent(row)
}

export function findDuplicateFilesByChecksum(checksum: string, excludeFileId?: string): LibraryImportDuplicate[] {
  const rows = getDb()
    .prepare(
      `${FILE_SELECT}
       WHERE f.deleted_at IS NULL AND f.checksum = ?
       ORDER BY lower(f.name), f.created_at`
    )
    .all(checksum) as FileRow[]
  return rows
    .filter((row) => row.id !== excludeFileId)
    .map((row) => ({ fileId: row.id, name: row.name, folderId: row.folder_id }))
}

/** 重命名文件：只改资料库显示名称，不动 storage_key / 磁盘文件 / 扩展名字段 */
export function renameLibraryFile(fileId: string, rawName: string): LibraryFile {
  const db = getDb()
  const row = requireActiveFileRow(db, fileId)
  const name = cleanFileName(rawName)
  if (activeFileNameExists(db, row.folder_id, name, fileId)) {
    throw new AppError(`当前文件夹下已经有同名文件「${name}」`)
  }
  db.prepare('UPDATE library_files SET name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), fileId)
  return getLibraryFile(fileId)
}

/** 移动文件：只改数据库 folder_id，不动受管存储里的物理文件 */
export function moveLibraryFile(fileId: string, folderId: string): LibraryFile {
  const db = getDb()
  const row = requireActiveFileRow(db, fileId)
  requireActiveFolder(db, folderId)
  if (row.folder_id === folderId) return mapFile(row)
  db.prepare('UPDATE library_files SET folder_id = ?, updated_at = ? WHERE id = ?').run(folderId, nowIso(), fileId)
  return getLibraryFile(fileId)
}

/** 文件软删除：只写 deleted_at，不删版本记录、不删受管存储文件 */
export function deleteLibraryFile(fileId: string): LibraryFile {
  const db = getDb()
  requireActiveFileRow(db, fileId)
  const now = nowIso()
  db.prepare('UPDATE library_files SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(
    now,
    now,
    fileId
  )
  return requireDeletedOrActiveFile(db, fileId)
}

/** 恢复已软删除的资料记录：原文件夹必须仍然有效，且同目录下没有同名有效文件；不自动改名不覆盖 */
export function restoreLibraryFile(fileId: string): LibraryFile {
  const db = getDb()
  const row = db.prepare('SELECT * FROM library_files WHERE id = ?').get(fileId) as FileRow | undefined
  if (!row) throw new AppError('资料库文件不存在')
  if (row.deleted_at === null) return getLibraryFile(fileId)
  const folder = findFolderRow(db, row.folder_id)
  if (!folder) throw new AppError('原文件夹已不存在，无法恢复该资料')
  if (activeFileNameExists(db, row.folder_id, row.name, fileId)) {
    throw new AppError(`当前文件夹下已经有同名文件「${row.name}」，无法恢复；请先改名或移走同名文件`)
  }
  db.prepare('UPDATE library_files SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(nowIso(), fileId)
  return getLibraryFile(fileId)
}

/** 记录文件新版本：版本表新增一行、主表更新当前 checksum/storage_key/size、解析状态绑定新版本并重置为 pending */
export function addLibraryFileVersion(input: AddLibraryFileVersionInput): LibraryFileVersion {
  const db = getDb()
  const file = requireActiveFileRow(db, input.fileId)
  if (!Number.isInteger(input.versionNumber) || input.versionNumber < 2) {
    throw new AppError('新版本号必须是不小于 2 的整数')
  }
  if (!Number.isInteger(input.fileSize) || input.fileSize < 0) throw new AppError('文件大小不合法')
  if (!input.checksum || !input.storageKey) throw new AppError('文件校验信息不完整')

  const existing = db
    .prepare('SELECT MAX(version_number) AS max_version FROM library_file_versions WHERE file_id = ?')
    .get(file.id) as { max_version: number | null }
  const maxVersion = Number(existing.max_version ?? 0)
  if (input.versionNumber !== maxVersion + 1) {
    throw new AppError(`版本号必须连续递增：当前最高 V${maxVersion}，新版本应为 V${maxVersion + 1}`)
  }
  const versionId = randomUUID()
  const now = nowIso()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO library_file_versions (
         id, file_id, version_number, checksum, storage_key, file_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(versionId, file.id, input.versionNumber, input.checksum, input.storageKey, input.fileSize, now)
    db.prepare(
      `UPDATE library_files
       SET checksum = ?, storage_key = ?, file_size = ?, updated_at = ?
       WHERE id = ?`
    ).run(input.checksum, input.storageKey, input.fileSize, now, file.id)
    db.prepare(
      `INSERT INTO library_file_contents (
         file_id, file_version_id, version_number, checksum, status, parser, derived_key,
         char_count, error_message, attempt_count, started_at, completed_at, parsed_at, updated_at
       ) VALUES (?, ?, ?, ?, 'pending', NULL, NULL, NULL, NULL, 0, NULL, NULL, NULL, ?)
       ON CONFLICT(file_id) DO UPDATE SET
         file_version_id = excluded.file_version_id,
         version_number = excluded.version_number,
         checksum = excluded.checksum,
         status = 'pending',
         parser = NULL,
         derived_key = NULL,
         char_count = NULL,
         error_message = NULL,
         attempt_count = 0,
         started_at = NULL,
         completed_at = NULL,
         parsed_at = NULL,
         updated_at = excluded.updated_at`
    ).run(file.id, versionId, input.versionNumber, input.checksum, now)
  })
  run()
  const version = db.prepare('SELECT * FROM library_file_versions WHERE id = ?').get(versionId) as VersionRow | undefined
  if (!version) throw new AppError('资料库文件版本写入失败')
  return mapVersion(version)
}

// ---------- 异步解析任务持久化（由 libraryParser 调用） ----------

export interface LibraryParseJob {
  fileId: string
  fileVersionId: string | null
  versionNumber: number
  checksum: string
  storageKey: string
  fileSize: number
  name: string
  extension: string | null
  attemptCount: number
}

/** 原子领取一个待解析任务：pending → processing，attempt_count+1；同一任务不会被并发领取 */
export function claimNextPendingParseJob(): LibraryParseJob | null {
  const db = getDb()
  const claim = db.transaction((): LibraryParseJob | null => {
    for (let guard = 0; guard < 20; guard += 1) {
      const row = db
        .prepare(
          `SELECT c.file_id, c.file_version_id, c.version_number, c.checksum, c.attempt_count,
                  f.name, f.extension, f.deleted_at,
                  COALESCE(v.storage_key, f.storage_key) AS storage_key,
                  COALESCE(v.file_size, f.file_size) AS file_size
           FROM library_file_contents c
           JOIN library_files f ON f.id = c.file_id
           LEFT JOIN library_file_versions v ON v.id = c.file_version_id
           WHERE c.status = 'pending' AND f.deleted_at IS NULL
           ORDER BY c.updated_at ASC, c.file_id ASC
           LIMIT 1`
        )
        .get() as
        | {
            file_id: string
            file_version_id: string | null
            version_number: number
            checksum: string
            attempt_count: number
            name: string
            extension: string | null
            deleted_at: string | null
            storage_key: string
            file_size: number
          }
        | undefined
      if (!row) return null
      const now = nowIso()
      const updated = db
        .prepare(
          `UPDATE library_file_contents
           SET status = 'processing', started_at = ?, attempt_count = attempt_count + 1,
               error_message = NULL, completed_at = NULL, parsed_at = NULL, updated_at = ?
           WHERE file_id = ? AND checksum = ? AND status = 'pending'`
        )
        .run(now, now, row.file_id, row.checksum)
      if (Number(updated.changes) > 0) {
        return {
          fileId: row.file_id,
          fileVersionId: row.file_version_id,
          versionNumber: Number(row.version_number ?? 1),
          checksum: row.checksum,
          storageKey: row.storage_key,
          fileSize: Number(row.file_size),
          name: row.name,
          extension: row.extension,
          attemptCount: Number(row.attempt_count ?? 0) + 1
        }
      }
    }
    return null
  })
  return claim()
}

export function markLibraryParseCompleted(input: {
  fileId: string
  checksum: string
  parser: string
  derivedKey: string
  charCount: number
}): boolean {
  const db = getDb()
  const now = nowIso()
  const result = db
    .prepare(
      `UPDATE library_file_contents
       SET status = 'completed', parser = ?, derived_key = ?, char_count = ?, error_message = NULL,
           completed_at = ?, parsed_at = ?, updated_at = ?
       WHERE file_id = ? AND checksum = ? AND status = 'processing'`
    )
    .run(input.parser, input.derivedKey, input.charCount, now, now, now, input.fileId, input.checksum)
  return Number(result.changes) > 0
}

export function markLibraryParseFailed(input: {
  fileId: string
  checksum: string
  errorMessage: string
}): boolean {
  const db = getDb()
  const now = nowIso()
  const result = db
    .prepare(
      `UPDATE library_file_contents
       SET status = 'failed', parser = NULL, derived_key = NULL, char_count = NULL,
           error_message = ?, completed_at = ?, parsed_at = ?, updated_at = ?
       WHERE file_id = ? AND checksum = ? AND status = 'processing'`
    )
    .run(input.errorMessage.slice(0, 1000), now, now, now, input.fileId, input.checksum)
  return Number(result.changes) > 0
}

export function markLibraryParseUnsupported(input: {
  fileId: string
  checksum: string
  message: string
}): boolean {
  const db = getDb()
  const now = nowIso()
  const result = db
    .prepare(
      `UPDATE library_file_contents
       SET status = 'unsupported', parser = NULL, derived_key = NULL, char_count = NULL,
           error_message = ?, completed_at = ?, parsed_at = ?, updated_at = ?
       WHERE file_id = ? AND checksum = ? AND status = 'processing'`
    )
    .run(input.message.slice(0, 1000), now, now, now, input.fileId, input.checksum)
  return Number(result.changes) > 0
}

/** 应用重启恢复：上次处于 processing 的任务重新置为 pending（状态已持久化，不丢任务） */
export function recoverInterruptedParseJobs(): number {
  const db = getDb()
  const now = nowIso()
  const result = db
    .prepare(
      `UPDATE library_file_contents
       SET status = 'pending', started_at = NULL, completed_at = NULL, parsed_at = NULL,
           error_message = '应用关闭时解析被中断，已重新排队', updated_at = ?
       WHERE status = 'processing'`
    )
    .run(now)
  return Number(result.changes)
}

/** 触发某个文件当前版本重新解析（只允许 failed 状态重试；completed 的重新解析走 force） */
export function resetLibraryFileContentForParse(fileId: string, opts: { force?: boolean } = {}): LibraryFileContentState {
  const db = getDb()
  const file = requireActiveFileRow(db, fileId)
  const content = readContentRow(db, file.id)
  if (!content) throw new AppError('资料库文件缺少解析状态记录')
  const status = normalizeStatus(content.status)
  if (status === 'processing' && !opts.force) throw new AppError('文件正在解析中，请稍候')
  if (status === 'pending' && !opts.force) return mapContent(content)
  if (status === 'unsupported' && !opts.force) throw new AppError('该文件格式暂不支持文本解析')
  if (status === 'completed' && !opts.force) return mapContent(content)
  if (status !== 'failed' && status !== 'processing' && status !== 'pending' && status !== 'completed') {
    throw new AppError('当前状态不能重新解析')
  }
  const now = nowIso()
  db.prepare(
    `UPDATE library_file_contents
     SET status = 'pending', parser = NULL, derived_key = NULL, char_count = NULL, error_message = NULL,
         started_at = NULL, completed_at = NULL, parsed_at = NULL, updated_at = ?
     WHERE file_id = ?`
  ).run(now, file.id)
  const updated = readContentRow(db, file.id)
  if (!updated) throw new AppError('资料库文件解析状态更新失败')
  return mapContent(updated)
}

/** 新版本落库后：把当前 pending 内容行重新绑定并重置解析状态（供 addLibraryFileVersion 之外的场景使用） */
export function getCurrentParseContentState(fileId: string): LibraryFileContentState {
  return getLibraryFileContentState(fileId)
}