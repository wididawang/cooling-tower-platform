import { accessSync, constants as fsConstants, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { APP_BACKUP_DIR, APP_DATA_ROOT, APP_DB_DIR, APP_TEMP_DIR } from '@shared/constants'

/**
 * 固定唯一数据存储位置（TASK-01）。
 *
 * - 首次启动只探测一次，优先识别已有数据库，后续把选择写入 AppData 下的 bootstrap-storage.json；
 * - 进程内只初始化一次 StorageProfile，之后所有 paths getter 都读同一个对象，不再按目录可写性动态切换；
 * - 配置的盘符/目录不可写时返回阻断信息，绝不在 AppData 偷偷新建一个空库；
 * - Legacy 与 AppData 两个库同时存在时，必须由用户明确选择其中一个。
 */

export type StorageMode = 'legacy' | 'portable' | 'custom'

export interface StorageProfile {
  profileVersion: 1
  mode: StorageMode
  dbPath: string
  dataDir: string
  backupDir: string
  tempDir: string
  defaultRootDir: string
  defaultLibraryRoot: string
  defaultPurchaseDir: string
  defaultInventoryDir: string
  defaultCadDir: string
  createdAt: string
  /** 用户已在双库并存提示中明确选择过，不再重复弹窗 */
  dualChoiceAcknowledged?: boolean
  acknowledgedOtherDb?: string | null
}

export interface DbKeyCounts {
  projects: number
  purchaseOrders: number
  libraryFiles: number
  coolingProducts: number
}

export interface DbInspectResult {
  schemaVersion: number
  counts: DbKeyCounts
}

export interface StorageCandidate {
  mode: StorageMode
  profile: StorageProfile
  exists: boolean
  sizeBytes: number | null
  updatedAt: string | null
  schemaVersion: number | null
  counts: DbKeyCounts | null
}

export type StorageResolveResult =
  | { status: 'ready'; profile: StorageProfile; source: 'stored' | 'probed' }
  | { status: 'needs-choice'; reason: 'dual-db'; candidates: StorageCandidate[]; message: string }
  | { status: 'needs-first-run'; candidates: StorageCandidate[] }
  | { status: 'blocked'; reason: string; message: string }

export interface StorageResolveOptions {
  /** 读取数据库版本与关键表记录数；测试可注入，省略时仅展示文件大小/时间 */
  inspectDb?: (file: string) => DbInspectResult | null
  now?: () => Date
  /** 引导配置目录覆盖（冒烟构建由主入口传入）；不传时始终使用默认 Roaming AppData 目录，不读环境变量 */
  bootstrapDirOverride?: string
}

const LEGACY_ROOT = 'G:\\LC\\AI产出'
const BOOTSTRAP_FILE = 'bootstrap-storage.json'
const STORAGE_ERROR_PREFIX = '数据位置不可用'

export class StorageUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StorageUnavailableError'
  }
}

export function appDataRoamingDir(): string {
  return process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
}

/** Electron userData 之前的引导配置目录：默认固定放当前用户 Roaming AppData；覆盖目录只由调用方显式传入 */
export function getBootstrapDir(bootstrapDirOverride?: string): string {
  const override = bootstrapDirOverride?.trim()
  if (override) return path.resolve(override)
  return path.join(appDataRoamingDir(), 'KeldeCoolingPlatform')
}

export function getBootstrapConfigPath(bootstrapDirOverride?: string): string {
  return path.join(getBootstrapDir(bootstrapDirOverride), BOOTSTRAP_FILE)
}

function nowIso(now?: () => Date): string {
  return (now ?? (() => new Date()))().toISOString()
}

function legacyProfile(now?: () => Date): StorageProfile {
  return {
    profileVersion: 1,
    mode: 'legacy',
    dbPath: path.join(APP_DB_DIR, 'app.db'),
    dataDir: APP_DATA_ROOT,
    backupDir: APP_BACKUP_DIR,
    tempDir: APP_TEMP_DIR,
    defaultRootDir: path.join(LEGACY_ROOT, '冷却塔资料'),
    defaultLibraryRoot: 'G:\\lc',
    defaultPurchaseDir: path.join(LEGACY_ROOT, '采购清单库'),
    defaultInventoryDir: path.join(LEGACY_ROOT, '库存材料库'),
    defaultCadDir: path.join(LEGACY_ROOT, 'CAD图纸库'),
    createdAt: nowIso(now)
  }
}

function portableProfile(now?: () => Date): StorageProfile {
  const root = path.join(appDataRoamingDir(), 'KeldeCoolingPlatform')
  return {
    profileVersion: 1,
    mode: 'portable',
    dbPath: path.join(root, 'database', 'app.db'),
    dataDir: path.join(root, 'data'),
    backupDir: path.join(root, 'backups'),
    tempDir: path.join(root, 'temp'),
    defaultRootDir: path.join(root, '冷却塔资料'),
    defaultLibraryRoot: path.join(root, '资料库'),
    defaultPurchaseDir: path.join(root, '采购清单库'),
    defaultInventoryDir: path.join(root, '库存材料库'),
    defaultCadDir: path.join(root, 'CAD图纸库'),
    createdAt: nowIso(now)
  }
}

/** 自定义数据目录：数据库/资料/备份/临时分开建在用户选择的根目录下 */
function customProfile(baseDir: string, now?: () => Date): StorageProfile {
  const base = path.resolve(baseDir)
  return {
    profileVersion: 1,
    mode: 'custom',
    dbPath: path.join(base, '冷却塔平台数据库', 'app.db'),
    dataDir: path.join(base, '冷却塔平台数据'),
    backupDir: path.join(base, '冷却塔平台备份'),
    tempDir: path.join(base, '冷却塔平台临时'),
    defaultRootDir: path.join(base, '冷却塔资料'),
    defaultLibraryRoot: path.join(base, '资料库'),
    defaultPurchaseDir: path.join(base, '采购清单库'),
    defaultInventoryDir: path.join(base, '库存材料库'),
    defaultCadDir: path.join(base, 'CAD图纸库'),
    createdAt: nowIso(now)
  }
}

export function isStorageMode(value: unknown): value is StorageMode {
  return value === 'legacy' || value === 'portable' || value === 'custom'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validateStoredProfile(raw: unknown): StorageProfile {
  if (!raw || typeof raw !== 'object') throw new Error('配置不是 JSON 对象')
  const candidate = raw as Partial<StorageProfile>
  if (candidate.profileVersion !== 1) throw new Error('配置版本不支持')
  if (!isStorageMode(candidate.mode)) throw new Error('存储模式不合法')
  const required: (keyof StorageProfile)[] = [
    'dbPath',
    'dataDir',
    'backupDir',
    'tempDir',
    'defaultRootDir',
    'defaultLibraryRoot',
    'defaultPurchaseDir',
    'defaultInventoryDir',
    'defaultCadDir'
  ]
  for (const key of required) {
    const value = candidate[key]
    if (!isNonEmptyString(value) || !path.isAbsolute(value)) throw new Error(`配置字段 ${String(key)} 不是绝对路径`)
  }
  if (path.basename(candidate.dbPath as string).toLowerCase() !== 'app.db') {
    throw new Error('数据库文件名必须为 app.db')
  }
  return {
    profileVersion: 1,
    mode: candidate.mode,
    dbPath: path.resolve(candidate.dbPath as string),
    dataDir: path.resolve(candidate.dataDir as string),
    backupDir: path.resolve(candidate.backupDir as string),
    tempDir: path.resolve(candidate.tempDir as string),
    defaultRootDir: path.resolve(candidate.defaultRootDir as string),
    defaultLibraryRoot: path.resolve(candidate.defaultLibraryRoot as string),
    defaultPurchaseDir: path.resolve(candidate.defaultPurchaseDir as string),
    defaultInventoryDir: path.resolve(candidate.defaultInventoryDir as string),
    defaultCadDir: path.resolve(candidate.defaultCadDir as string),
    createdAt: isNonEmptyString(candidate.createdAt) ? candidate.createdAt : new Date().toISOString(),
    dualChoiceAcknowledged: candidate.dualChoiceAcknowledged === true,
    acknowledgedOtherDb: isNonEmptyString(candidate.acknowledgedOtherDb) ? candidate.acknowledgedOtherDb : null
  }
}

/** 读 bootstrap 配置；文件不存在返回 null；文件损坏抛 StorageUnavailableError（不能静默当首次启动） */
export function loadStoredProfile(bootstrapDirOverride?: string): StorageProfile | null {
  const file = getBootstrapConfigPath(bootstrapDirOverride)
  if (!existsSync(file)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return validateStoredProfile(parsed)
  } catch (error) {
    throw new StorageUnavailableError(
      `数据位置配置文件损坏：${file}（${
        error instanceof Error ? error.message : String(error)
      }）。为避免在错误位置新建空库，已停止启动；请检查或恢复该文件后重试。`
    )
  }
}

/** 原子写入 bootstrap 配置：先写 .tmp 再改名 */
export function saveStoredProfile(profile: StorageProfile, bootstrapDirOverride?: string): void {
  const file = getBootstrapConfigPath(bootstrapDirOverride)
  const dir = path.dirname(file)
  mkdirSync(dir, { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, file)
  } catch (error) {
    try {
      writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`, 'utf8')
    } catch {
      /* 上面失败再抛原始错误 */
    }
    throw error
  } finally {
    try {
      if (existsSync(tmp)) {
        // rename 成功后 tmp 已不存在；失败时清掉残留
        writeFileSync(tmp, '', 'utf8')
      }
    } catch {
      /* ignore */
    }
  }
}

export { legacyProfile, portableProfile, customProfile }

/** 找目标路径最近的已存在祖先（用于判断盘符/目录是否可写） */
function nearestExistingAncestor(target: string): string | null {
  let current = path.resolve(target)
  for (let depth = 0; depth < 64; depth += 1) {
    if (existsSync(current)) return current
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
  return null
}

function canWrite(targetDir: string): boolean {
  try {
    if (existsSync(targetDir)) {
      if (!statSync(targetDir).isDirectory()) return false
      accessSync(targetDir, fsConstants.W_OK)
      return true
    }
    const ancestor = nearestExistingAncestor(targetDir)
    if (!ancestor) return false
    if (!statSync(ancestor).isDirectory()) return false
    accessSync(ancestor, fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 返回阻断原因；null 表示配置的数据位置可用。
 * 规则：盘符根不存在（如 G 盘未连接）、数据库目录/备份目录/临时目录不可写、已有库文件不可读写，均阻断。
 */
export function profileBlockReason(profile: StorageProfile): string | null {
  const root = path.parse(profile.dbPath).root
  if (root && !existsSync(root)) {
    return `数据位置所在磁盘不可用（${root} 未连接或被移除），数据库位于：${profile.dbPath}。` +
      '程序不会在其他位置新建空库；请恢复磁盘连接后重试。'
  }
  if (existsSync(profile.dbPath)) {
    try {
      accessSync(profile.dbPath, fsConstants.R_OK | fsConstants.W_OK)
    } catch {
      return `数据库文件不可读写（只读或被占用）：${profile.dbPath}。已阻止启动，请检查文件权限后重试。`
    }
  }
  for (const [label, dir] of [
    ['数据库目录', path.dirname(profile.dbPath)],
    ['数据目录', profile.dataDir],
    ['备份目录', profile.backupDir],
    ['临时目录', profile.tempDir]
  ] as const) {
    if (!canWrite(dir)) {
      return `${label}不可写：${dir}。当前数据位置只读或没有权限，已阻止启动；程序不会切换到其他磁盘新建空库。`
    }
  }
  return null
}

function statDb(file: string): { sizeBytes: number; updatedAt: string } | null {
  try {
    const info = statSync(file)
    if (!info.isFile()) return null
    return { sizeBytes: info.size, updatedAt: info.mtime.toISOString() }
  } catch {
    return null
  }
}

function probeCandidate(
  mode: StorageMode,
  profile: StorageProfile,
  inspectDb?: (file: string) => DbInspectResult | null
): StorageCandidate {
  const stat = statDb(profile.dbPath)
  let inspected: DbInspectResult | null = null
  if (stat && inspectDb) {
    try {
      inspected = inspectDb(profile.dbPath)
    } catch {
      inspected = null
    }
  }
  return {
    mode,
    profile,
    exists: stat !== null,
    sizeBytes: stat?.sizeBytes ?? null,
    updatedAt: stat?.updatedAt ?? null,
    schemaVersion: inspected?.schemaVersion ?? null,
    counts: inspected?.counts ?? null
  }
}

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * 启动时解析数据位置。不修改磁盘（除"只有一个旧库"时把探测结果固化写入 bootstrap 配置）。
 * - 已有配置：校验配置位置可用 + 双库并存未确认时要求用户选择；
 * - 无配置：按两个已知旧位置探测，只有一个库就直接识别；两个都有要求选择；都没有走首次引导。
 */
export function resolveStorageProfile(options: StorageResolveOptions = {}): StorageResolveResult {
  const legacy = legacyProfile(options.now)
  const portable = portableProfile(options.now)
  let stored: StorageProfile | null = null
  try {
    stored = loadStoredProfile(options.bootstrapDirOverride)
  } catch (error) {
    return {
      status: 'blocked',
      reason: 'config',
      message: error instanceof Error ? error.message : String(error)
    }
  }

  if (stored) {
    const blockReason = profileBlockReason(stored)
    if (blockReason) return { status: 'blocked', reason: 'unavailable', message: blockReason }
    // 第 11B 前置修复：已有配置时只用 stat 判断是否存在双库，不打开任何 SQLite 文件；
    // 只有确实需要在界面上展示候选信息时才调用 inspectDb 读取版本/条数，避免正常启动触碰其他位置的数据库（含生产旧库的 -shm）。
    const legacyCandidate = probeCandidate('legacy', legacy)
    const portableCandidate = probeCandidate('portable', portable)
    if (legacyCandidate.exists && portableCandidate.exists) {
      const other = samePath(stored.dbPath, legacy.dbPath) ? portable : legacy
      const acknowledged =
        stored.dualChoiceAcknowledged === true &&
        typeof stored.acknowledgedOtherDb === 'string' &&
        samePath(stored.acknowledgedOtherDb, other.dbPath)
      if (!acknowledged) {
        return {
          status: 'needs-choice',
          reason: 'dual-db',
          candidates: [probeCandidate('legacy', legacy, options.inspectDb), probeCandidate('portable', portable, options.inspectDb)],
          message: '检测到旧版数据目录与 AppData 位置同时存在数据库，请明确选择要使用的数据位置。程序不会自动合并或覆盖任何一份数据。'
        }
      }
    }
    return { status: 'ready', profile: stored, source: 'stored' }
  }

  const legacyCandidate = probeCandidate('legacy', legacy, options.inspectDb)
  const portableCandidate = probeCandidate('portable', portable, options.inspectDb)

  if (legacyCandidate.exists && portableCandidate.exists) {
    return {
      status: 'needs-choice',
      reason: 'dual-db',
      candidates: [legacyCandidate, portableCandidate],
      message: '检测到两个可用的数据库，请选择要使用的一份作为唯一数据位置。程序不会自动合并、覆盖或删除另一份。'
    }
  }

  const chosen = legacyCandidate.exists ? legacyCandidate : portableCandidate.exists ? portableCandidate : null
  if (chosen) {
    saveStoredProfile(chosen.profile, options.bootstrapDirOverride)
    return { status: 'ready', profile: chosen.profile, source: 'probed' }
  }

  return { status: 'needs-first-run', candidates: [legacyCandidate, portableCandidate] }
}

/** 用户做出选择后固化为唯一 profile（双库并存时记录已确认的另一份库路径） */
export function persistChosenProfile(
  profile: StorageProfile,
  acknowledgedOtherDb?: string | null,
  bootstrapDirOverride?: string
): StorageProfile {
  const next: StorageProfile = {
    ...profile,
    createdAt: new Date().toISOString(),
    dualChoiceAcknowledged: acknowledgedOtherDb !== undefined,
    acknowledgedOtherDb: acknowledgedOtherDb && acknowledgedOtherDb.length > 0 ? acknowledgedOtherDb : null
  }
  saveStoredProfile(next, bootstrapDirOverride)
  return next
}

/* ------------------------------ 进程内单例 ------------------------------ */

let activeProfile: StorageProfile | null = null

export function getActiveStorageProfile(): StorageProfile | null {
  return activeProfile
}

export function hasActiveStorageProfile(): boolean {
  return activeProfile !== null
}

/** 只允许初始化一次；初始化前必须通过 resolveStorageProfile 并消除阻断/冲突 */
export function initializeStorageProfile(profile: StorageProfile): StorageProfile {
  if (activeProfile) {
    throw new Error('数据存储位置在进程生命周期内不能切换；需要迁移数据请使用「迁移数据位置」并在重启后生效')
  }
  const reason = profileBlockReason(profile)
  if (reason) throw new StorageUnavailableError(reason)
  activeProfile = { ...profile }
  return activeProfile
}

/** 仅供单元测试重置进程内单例 */
export function resetStorageProfileForTest(): void {
  activeProfile = null
}

export function formatStorageError(error: unknown): string {
  if (error instanceof StorageUnavailableError) return error.message
  return `${STORAGE_ERROR_PREFIX}：${error instanceof Error ? error.message : String(error)}`
}

export function describeCandidate(candidate: StorageCandidate): string {
  const parts: string[] = []
  parts.push(candidate.mode === 'legacy' ? '旧版 G 盘目录' : candidate.mode === 'portable' ? '本机 AppData 目录' : '自定义目录')
  if (candidate.exists) {
    if (candidate.sizeBytes !== null) parts.push(`${(candidate.sizeBytes / 1024 / 1024).toFixed(1)} MB`)
    if (candidate.updatedAt) parts.push(`更新于 ${new Date(candidate.updatedAt).toLocaleString('zh-CN')}`)
    if (candidate.schemaVersion !== null) parts.push(`schema v${candidate.schemaVersion}`)
    if (candidate.counts) {
      parts.push(
        `项目 ${candidate.counts.projects} / 采购单 ${candidate.counts.purchaseOrders} / 资料 ${candidate.counts.libraryFiles} / 产品 ${candidate.counts.coolingProducts}`
      )
    }
  } else {
    parts.push('未发现数据库')
  }
  parts.push(`路径：${candidate.profile.dbPath}`)
  return parts.join('；')
}