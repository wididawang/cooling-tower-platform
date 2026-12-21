import { getDb } from '@main/db'
import { isProjectStatus } from '@shared/constants'
import { parseTowerGroupsJson, serializeTowerGroups } from '@shared/towerGroups'
import type { Project, ProjectListQuery, ProjectPatch, ProjectStatus } from '@shared/types'

interface ProjectRow {
  id: string
  code: string
  name: string
  customer: string | null
  contract_no: string | null
  tower_type: string | null
  tower_groups: string | null
  status: string
  root_dir: string | null
  remark: string | null
  deleted_at: string | null
  original_code: string | null
  created_at: string
  updated_at: string
}

const SELECT_COLUMNS =
  'id, code, name, customer, contract_no, tower_type, tower_groups, status, root_dir, remark, deleted_at, original_code, created_at, updated_at'

const PATCH_COLUMNS: Record<keyof ProjectPatch, string> = {
  code: 'code',
  name: 'name',
  customer: 'customer',
  contractNo: 'contract_no',
  towerType: 'tower_type',
  towerGroups: 'tower_groups',
  status: 'status',
  remark: 'remark'
}

function toStatus(value: string): ProjectStatus {
  return isProjectStatus(value) ? value : '设计中'
}

function mapRow(row: ProjectRow): Project {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    customer: row.customer,
    contractNo: row.contract_no,
    towerType: row.tower_type,
    towerGroups: parseTowerGroupsJson(row.tower_groups),
    status: toStatus(row.status),
    rootDir: row.root_dir,
    remark: row.remark,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function listProjects(query: ProjectListQuery): Project[] {
  const db = getDb()
  const conditions: string[] = ['deleted_at IS NULL']
  const params: Record<string, string> = {}
  if (query.status) {
    conditions.push('status = @status')
    params.status = query.status
  }
  const keyword = query.keyword?.trim()
  if (keyword) {
    conditions.push("(code LIKE @keyword OR name LIKE @keyword OR IFNULL(customer, '') LIKE @keyword)")
    params.keyword = `%${keyword}%`
  }
  const sql = `SELECT ${SELECT_COLUMNS} FROM projects WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC`
  const rows = db.prepare(sql).all(params) as ProjectRow[]
  return rows.map(mapRow)
}

export function findById(id: string): Project | null {
  const row = getDb().prepare(`SELECT ${SELECT_COLUMNS} FROM projects WHERE id = ? AND deleted_at IS NULL`).get(id) as
    ProjectRow | undefined
  return row ? mapRow(row) : null
}

/** 编号全局唯一（含已软删除的项目），否则会撞数据库的 UNIQUE 约束 */
export function existsByCode(code: string): boolean {
  const row = getDb().prepare('SELECT 1 FROM projects WHERE code = ? LIMIT 1').get(code) as unknown
  return row !== undefined
}

/** 改编号时用：排除当前项目，避免“改成自己原来的编号”被误判重复 */
export function existsByCodeExcept(code: string, id: string): boolean {
  const row = getDb().prepare('SELECT 1 FROM projects WHERE code = ? AND id <> ? LIMIT 1').get(code, id) as unknown
  return row !== undefined
}

export function insertProject(project: Project): void {
  getDb()
    .prepare(
      `INSERT INTO projects (id, code, name, customer, contract_no, tower_type, tower_groups, status, root_dir, remark, deleted_at, created_at, updated_at)
       VALUES (@id, @code, @name, @customer, @contractNo, @towerType, @towerGroups, @status, @rootDir, @remark, @deletedAt, @createdAt, @updatedAt)`
    )
    .run({
      id: project.id,
      code: project.code,
      name: project.name,
      customer: project.customer,
      contractNo: project.contractNo,
      towerType: project.towerType,
      towerGroups: serializeTowerGroups(project.towerGroups),
      status: project.status,
      rootDir: project.rootDir,
      remark: project.remark,
      deletedAt: project.deletedAt,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt
    })
}

export function applyPatch(id: string, patch: ProjectPatch, updatedAt: string, rootDir?: string): void {
  const keys = Object.keys(patch) as (keyof ProjectPatch)[]
  if (keys.length === 0 && !rootDir) return
  const assignments: string[] = []
  const params: Record<string, string | null> = { id, updatedAt }
  for (const key of keys) {
    const value = patch[key]
    if (value === undefined) continue
    assignments.push(`${PATCH_COLUMNS[key]} = @${key}`)
    params[key] = key === 'towerGroups' ? serializeTowerGroups(value) : (value as string | null)
  }
  // 改编号时目录跟着改名，这里把新的绝对路径一起写进去，避免 code 和 root_dir 脱节
  if (rootDir) {
    assignments.push('root_dir = @rootDir')
    params.rootDir = rootDir
  }
  if (assignments.length === 0) return
  const sql = `UPDATE projects SET ${assignments.join(', ')}, updated_at = @updatedAt WHERE id = @id AND deleted_at IS NULL`
  getDb().prepare(sql).run(params)
}

/**
 * 软删除并释放编号：删掉的项目不能让「编号已存在」一直卡着，
 * 把 code 改成「原编号#删除<时间戳>」，用户还能用同一编号重新建项目。
 */
export function softDelete(id: string, deletedAt: string): void {
  const db = getDb()
  const row = db.prepare('SELECT code FROM projects WHERE id = ? AND deleted_at IS NULL').get(id) as
    { code: string } | undefined
  if (!row) return
  const released = `${row.code}#删除${deletedAt.replace(/[:.]/g, '').slice(0, 15)}`
  db.prepare(
    `UPDATE projects SET original_code = @originalCode, code = @code, deleted_at = @deletedAt, updated_at = @deletedAt
     WHERE id = @id AND deleted_at IS NULL`
  ).run({ id, originalCode: row.code, code: released, deletedAt })
}

/** 最近删除列表：只读，按删除时间倒序 */
export function listDeletedProjects(): Project[] {
  const rows = getDb()
    .prepare(`SELECT ${SELECT_COLUMNS} FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`)
    .all() as ProjectRow[]
  return rows.map(mapRow)
}

/**
 * 恢复软删除的项目：优先用原编号；原编号已经被新项目占用时，
 * 自动改成「原编号-恢复」「原编号-恢复2」…，保证能恢复成功。
 */
export function restoreProject(id: string, updatedAt: string): { project: Project; codeChanged: boolean } | null {
  const db = getDb()
  const row = db.prepare('SELECT code, original_code FROM projects WHERE id = ? AND deleted_at IS NOT NULL').get(id) as
    { code: string; original_code: string | null } | undefined
  if (!row) return null
  const base = row.original_code ?? row.code.replace(/#删除[0-9T:-]+$/, '')
  const isTaken = (code: string): boolean =>
    db.prepare('SELECT 1 FROM projects WHERE code = ? AND id <> ? LIMIT 1').get(code, id) !== undefined
  let nextCode = base
  if (isTaken(nextCode)) {
    nextCode = `${base}-恢复`
    let seq = 2
    while (isTaken(nextCode)) {
      nextCode = `${base}-恢复${seq}`
      seq += 1
    }
  }
  db.prepare(
    `UPDATE projects SET code = @code, original_code = NULL, deleted_at = NULL, updated_at = @updatedAt
     WHERE id = @id AND deleted_at IS NOT NULL`
  ).run({ id, code: nextCode, updatedAt })
  const project = findById(id)
  if (!project) return null
  return { project, codeChanged: nextCode !== base }
}
