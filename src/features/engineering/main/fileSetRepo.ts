import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type { EngineeringFileSet, FileSetDetail, FileSetEntry } from '@features/engineering/types'

/**
 * 历史工程文件绑定（仅数据库归档信息）：
 * - 第 10 阶段起，业务资料统一使用内置资料库（library_files / library_file_versions / fileId）；
 * - engineering_file_sets / engineering_file_entries 保留历史记录与历史路径文本，仅作不可执行的归档展示；
 * - 不再 stat/readdir/readFile 任何外部目录或文件，不再扫描旧目录，也不再打开历史外部路径。
 */

type Db = ReturnType<typeof getDb>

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

function assertConfigExists(db: Db, configId: string): void {
  const row = db.prepare('SELECT id FROM tower_configurations WHERE id = ?').get(configId) as
    | { id: string }
    | undefined
  if (!row) throw new AppError('配置不存在')
}

/**
 * 读取某套配置的历史工程文件归档信息。
 * 只读数据库，不访问磁盘；保存时的历史值原样返回，不更新 exists_status。
 */
export function getFileSetDetail(
  configId: string,
  _opts: { record?: boolean; checkReferences?: boolean } = {}
): FileSetDetail {
  const db = getDb()
  assertConfigExists(db, configId)
  const set = readSet(db, configId)
  const entries = set ? listEntries(db, set.id) : []
  return {
    configId,
    set,
    entries,
    issues: [],
    checkedAt: new Date().toISOString()
  }
}

/** 历史外部目录扫描已停用：工程资料统一通过内置资料库导入/检索/打开 */
export function scanFileSet(_configId: string): FileSetDetail {
  throw new AppError('历史外部目录扫描已停用，请通过内置资料库导入和管理工程资料')
}

/** 历史外部路径已归档，不再提供打开能力；请使用资料库文件 ID 打开受管副本 */
export function assertAuthorizedLegacyPath(_absPath: string, _kind: 'file' | 'folder'): string {
  throw new AppError('历史外部路径仅作归档信息保留，平台不再访问本地路径；请通过内置资料库打开文件')
}