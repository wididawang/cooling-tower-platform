import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import type {
  LibraryFileUsageRef,
  LibraryFileUsageSnapshot,
  LibraryUsageBusinessType,
  SchemeGenerationRecord
} from '../types'

type Db = ReturnType<typeof getDb>

interface UsageRefRow {
  id: string
  business_type: string
  business_id: string
  configuration_id: string
  file_id: string
  file_version_id: string
  version_number: number
  file_name: string
  folder_id: string | null
  folder_path: string | null
  file_size: number
  checksum: string
  parse_status: string
  content_used: number
  used_at: string
}

interface SchemeGenerationRow {
  id: string
  configuration_id: string
  revision_id: string | null
  tower_qty: number
  customer_name: string | null
  note: string | null
  generated_at: string
}

function mapUsageRef(row: UsageRefRow): LibraryFileUsageRef {
  return {
    id: row.id,
    businessType: row.business_type === 'order' ? 'order' : 'scheme',
    businessId: row.business_id,
    configurationId: row.configuration_id,
    fileId: row.file_id,
    fileVersionId: row.file_version_id,
    versionNumber: Number(row.version_number),
    fileName: row.file_name,
    folderId: row.folder_id,
    folderPath: row.folder_path,
    fileSize: Number(row.file_size),
    checksum: row.checksum,
    parseStatus: row.parse_status as LibraryFileUsageRef['parseStatus'],
    contentUsed: row.content_used === 1,
    usedAt: row.used_at
  }
}

/** 在给定事务连接内写入业务资料引用快照；失败由外层事务整体回滚 */
export function insertLibraryUsageRefs(
  db: Db,
  businessType: LibraryUsageBusinessType,
  businessId: string,
  snapshots: LibraryFileUsageSnapshot[]
): void {
  if (snapshots.length === 0) return
  const insert = db.prepare(
    `INSERT INTO library_usage_refs (
       id, business_type, business_id, configuration_id, file_id, file_version_id, version_number, file_name,
       folder_id, folder_path, file_size, checksum, parse_status, content_used, used_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const snapshot of snapshots) {
    insert.run(
      randomUUID(),
      businessType,
      businessId,
      snapshot.configurationId,
      snapshot.fileId,
      snapshot.fileVersionId,
      snapshot.versionNumber,
      snapshot.fileName,
      snapshot.folderId,
      snapshot.folderPath,
      snapshot.fileSize,
      snapshot.checksum,
      snapshot.parseStatus,
      snapshot.contentUsed ? 1 : 0,
      snapshot.usedAt
    )
  }
}

export function listLibraryUsageRefs(
  businessType: LibraryUsageBusinessType,
  businessId: string
): LibraryFileUsageRef[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT * FROM library_usage_refs
       WHERE business_type = ? AND business_id = ?
       ORDER BY folder_path, file_name, id`
    )
    .all(businessType, businessId) as unknown as UsageRefRow[]
  return rows.map(mapUsageRef)
}

export interface RecordSchemeGenerationInput {
  schemeId: string
  configurationId: string
  revisionId: string | null
  towerQty: number
  customerName: string | null
  note: string | null
  generatedAt: string
  refs: LibraryFileUsageSnapshot[]
}

/** 方案生成记录 + 资料引用快照在同一个事务内写入；任一步失败都不留下半套记录 */
export function recordSchemeGeneration(input: RecordSchemeGenerationInput): void {
  const db = getDb()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO scheme_generations (
         id, configuration_id, revision_id, tower_qty, customer_name, note, generated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.schemeId,
      input.configurationId,
      input.revisionId,
      input.towerQty,
      input.customerName,
      input.note,
      input.generatedAt
    )
    insertLibraryUsageRefs(db, 'scheme', input.schemeId, input.refs)
  })
  run()
}

export function getSchemeGeneration(schemeId: string): SchemeGenerationRecord | null {
  const db = getDb()
  const row = db.prepare('SELECT * FROM scheme_generations WHERE id = ?').get(schemeId) as unknown as
    | SchemeGenerationRow
    | undefined
  if (!row) return null
  return {
    id: row.id,
    configurationId: row.configuration_id,
    revisionId: row.revision_id,
    towerQty: Number(row.tower_qty),
    customerName: row.customer_name,
    note: row.note,
    generatedAt: row.generated_at,
    refs: listLibraryUsageRefs('scheme', schemeId)
  }
}