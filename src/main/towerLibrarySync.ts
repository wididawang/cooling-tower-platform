import { createHash, randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'

/**
 * 塔型资料库 Skill 数据写回（只写独立副本 Skill 根目录下的两个固定文件）：
 * - data/towers.json：唯一数据源
 * - templates/data/towers-data.js：页面内嵌数据，格式与 tools/sync-data.mjs 逐字节一致
 *
 * 安全边界：
 * - 不接受页面传入的任何路径，只认固定的两个相对路径；
 * - 写前校验数据结构，非法数据不触碰原文件；
 * - 按 data/towers.json 的内容哈希检测外部修改，冲突时不写入、交回页面处理；
 * - 两个文件先写同目录临时文件并回读校验，再备份旧文件、依次替换；第二步替换失败自动回滚；
 * - 回滚未能确认成功时，抛出的错误里写明两个文件各自的实际状态，绝不报告成功。
 */

export const TOWERS_JSON_RELATIVE = 'data/towers.json'
export const TOWERS_DATA_JS_RELATIVE = 'templates/data/towers-data.js'
export const TOWERS_BACKUP_DIR_RELATIVE = 'data/backups'
export const TOWERS_BACKUP_KEEP = 20

/** 与 tools/sync-data.mjs 的输出保持一致（逐字节），改这里必须同步改脚本 */
const TOWERS_DATA_JS_HEADER =
  '/* 自动生成，不要手改：源文件 data/towers.json，改完运行 node tools/sync-data.mjs */\n'
const TOWERS_DATA_JS_PREFIX = 'window.TOWER_LIBRARY_DATA = '

export const MAX_TOWERS_DOCUMENT_BYTES = 2 * 1024 * 1024
const MAX_TOWER_COUNT = 500
const MAX_TEMPLATE_COUNT = 500
const MAX_MATERIAL_ROWS = 20000

/** 与页面 tower-library.html 的 WHOLE_UNITS 保持一致：这些单位只收整数 */
const WHOLE_UNITS = new Set([
  '件',
  '张',
  '台',
  '个',
  '套',
  '只',
  '根',
  '块',
  '组',
  '副',
  '把',
  '片',
  '支',
  '座',
  '扇',
  '层',
  '条'
])
const TOWER_STATUSES = new Set(['draft', 'active', 'archived'])
const BACKUP_NAME_PATTERN = /^towers-\d{8}-\d{6}-\d{3}(-\d+)?\.json$/

export interface TowersMaterialTemplate {
  key: string
  label: string
  group: string
  defaultUnit: string
  defaultQtyPerTower: number
  builtin: boolean
  note: string
}

export interface TowersMaterialRow {
  id: string
  categoryKey: string
  category: string
  name: string
  spec: string
  unit: string
  qtyPerTower: number | null
  note: string
}

export interface TowersTower {
  id: string
  modelCode: string
  /** 已废弃（去配置化）：旧数据可带，校验接受但规范化时丢弃；新数据不再写 */
  configurationName?: string
  towerQty: number
  status: 'draft' | 'active' | 'archived'
  note: string
  materials: TowersMaterialRow[]
  createdAt: string
  updatedAt: string
}

export interface TowersDocument {
  schemaVersion: 1
  updatedAt: string
  materialTemplates: TowersMaterialTemplate[]
  towers: TowersTower[]
}

export type TowersValidationResult = { ok: true; doc: TowersDocument } | { ok: false; message: string }

export interface TowerLibrarySyncInfo {
  /** data/towers.json 当前内容的 SHA-256（小写十六进制） */
  hash: string
  updatedAt: string
}

export interface TowerLibrarySyncSnapshot extends TowerLibrarySyncInfo {
  /** 校验通过后的完整文档；文件能解析但结构不合法时为 null */
  data: TowersDocument | null
}

export type TowerLibrarySaveResult =
  | { code: 'saved'; hash: string; updatedAt: string; backupFile: string }
  | {
      code: 'conflict'
      message: string
      currentHash: string
      currentUpdatedAt: string
      currentData: TowersDocument | null
    }

export interface TowerLibrarySaveInput {
  data: unknown
  /** 页面加载或上次成功写入时拿到的 data/towers.json 哈希；与当前文件不一致即视为外部修改 */
  baseHash: string
}

export interface TowerLibrarySaveHooks {
  /** 测试注入用；默认 fs.rename。生产路径不传 */
  renameFile?: (from: string, to: string) => Promise<void>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIsoDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false
  return Number.isFinite(Date.parse(value))
}

function checkExactKeys(
  obj: Record<string, unknown>,
  expected: readonly string[],
  where: string,
  optional: readonly string[] = []
): void {
  for (const key of expected) {
    if (!(key in obj)) throw new Error(`${where} 缺少字段 ${key}`)
  }
  const allowed = new Set([...expected, ...optional])
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new Error(`${where} 出现未知字段 ${key}`)
  }
}

function requireString(
  value: unknown,
  where: string,
  maxLength: number,
  options: { allowEmpty?: boolean } = {}
): string {
  if (typeof value !== 'string') throw new Error(`${where} 必须是字符串`)
  if (value.length > maxLength) throw new Error(`${where} 超过 ${maxLength} 个字符`)
  if (!options.allowEmpty && value.trim().length === 0) throw new Error(`${where} 不能为空`)
  return value
}

/**
 * 校验并按数据模型字段顺序重建文档（未知字段直接拒绝，不静默丢弃）。
 * 通过后返回的文档只含规定字段，可直接序列化写盘。
 */
export function validateTowersDocument(input: unknown): TowersValidationResult {
  try {
    return { ok: true, doc: normalizeTowersDocument(input) }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

function normalizeTowersDocument(input: unknown): TowersDocument {
  if (!isPlainObject(input)) throw new Error('顶层必须是对象')
  checkExactKeys(input, ['schemaVersion', 'updatedAt', 'materialTemplates', 'towers'], '顶层')
  if (input.schemaVersion !== 1) throw new Error('schemaVersion 必须是 1')
  if (!isIsoDateTime(input.updatedAt)) throw new Error('updatedAt 不是合法的 ISO 时间（带时区）')

  const rawTemplates = input.materialTemplates
  if (!Array.isArray(rawTemplates)) throw new Error('materialTemplates 必须是数组')
  if (rawTemplates.length === 0) throw new Error('materialTemplates 不能为空')
  if (rawTemplates.length > MAX_TEMPLATE_COUNT) throw new Error(`materialTemplates 超过 ${MAX_TEMPLATE_COUNT} 个上限`)

  const templateKeys = new Set<string>()
  const materialTemplates: TowersMaterialTemplate[] = rawTemplates.map((item, index) => {
    const where = `materialTemplates[${index}]`
    if (!isPlainObject(item)) throw new Error(`${where} 必须是对象`)
    checkExactKeys(
      item,
      ['key', 'label', 'group', 'defaultUnit', 'defaultQtyPerTower', 'builtin', 'note'],
      where
    )
    const key = requireString(item.key, `${where}.key`, 60)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) throw new Error(`${where}.key 只能用小写字母、数字和连字符`)
    if (templateKeys.has(key)) throw new Error(`${where}.key 重复：${key}`)
    templateKeys.add(key)
    const label = requireString(item.label, `${where}.label`, 100)
    const group = requireString(item.group, `${where}.group`, 50, { allowEmpty: true })
    const defaultUnit = requireString(item.defaultUnit, `${where}.defaultUnit`, 30, { allowEmpty: true })
    const defaultQty = item.defaultQtyPerTower
    if (typeof defaultQty !== 'number' || !Number.isFinite(defaultQty) || defaultQty < 0) {
      throw new Error(`${where}.defaultQtyPerTower 必须是不小于 0 的数字`)
    }
    if (typeof item.builtin !== 'boolean') throw new Error(`${where}.builtin 必须是布尔值`)
    const note = requireString(item.note, `${where}.note`, 500, { allowEmpty: true })
    return { key, label, group, defaultUnit, defaultQtyPerTower: defaultQty, builtin: item.builtin, note }
  })

  const rawTowers = input.towers
  if (!Array.isArray(rawTowers)) throw new Error('towers 必须是数组')
  if (rawTowers.length > MAX_TOWER_COUNT) throw new Error(`towers 超过 ${MAX_TOWER_COUNT} 个上限`)

  const towerIds = new Set<string>()
  const modelCodes = new Set<string>()
  let totalRows = 0

  const towers: TowersTower[] = rawTowers.map((item, index) => {
    const where = `towers[${index}]`
    if (!isPlainObject(item)) throw new Error(`${where} 必须是对象`)
    // configurationName 已废弃：可选，旧数据带了也接受（下方校验后丢弃），缺失不再报错
    checkExactKeys(
      item,
      ['id', 'modelCode', 'towerQty', 'status', 'note', 'materials', 'createdAt', 'updatedAt'],
      where,
      ['configurationName']
    )
    const id = requireString(item.id, `${where}.id`, 100)
    if (towerIds.has(id)) throw new Error(`${where}.id 重复：${id}`)
    towerIds.add(id)
    const modelCode = requireString(item.modelCode, `${where}.modelCode`, 120).trim()
    const modelKey = modelCode.toLowerCase()
    if (modelCodes.has(modelKey)) throw new Error(`塔型型号重复：${modelCode}`)
    modelCodes.add(modelKey)
    if ('configurationName' in item) {
      requireString(item.configurationName, `${where}.configurationName`, 200, { allowEmpty: true })
    }
    const towerQty = item.towerQty
    if (typeof towerQty !== 'number' || !Number.isInteger(towerQty) || towerQty < 1 || towerQty > 1000000) {
      throw new Error(`${where}.towerQty 必须是 1 到 1000000 之间的整数`)
    }
    const status = item.status
    if (typeof status !== 'string' || !TOWER_STATUSES.has(status)) {
      throw new Error(`${where}.status 只能是 draft、active 或 archived`)
    }
    const note = requireString(item.note, `${where}.note`, 2000, { allowEmpty: true })
    if (!isIsoDateTime(item.createdAt)) throw new Error(`${where}.createdAt 不是合法的 ISO 时间（带时区）`)
    if (!isIsoDateTime(item.updatedAt)) throw new Error(`${where}.updatedAt 不是合法的 ISO 时间（带时区）`)
    if (!Array.isArray(item.materials)) throw new Error(`${where}.materials 必须是数组`)

    const rowIds = new Set<string>()
    const materials: TowersMaterialRow[] = item.materials.map((row, rowIndex) => {
      const rowWhere = `${where}.materials[${rowIndex}]`
      if (!isPlainObject(row)) throw new Error(`${rowWhere} 必须是对象`)
      checkExactKeys(
        row,
        ['id', 'categoryKey', 'category', 'name', 'spec', 'unit', 'qtyPerTower', 'note'],
        rowWhere
      )
      const rowId = requireString(row.id, `${rowWhere}.id`, 100)
      if (rowIds.has(rowId)) throw new Error(`${rowWhere}.id 重复：${rowId}`)
      rowIds.add(rowId)
      const categoryKey = requireString(row.categoryKey, `${rowWhere}.categoryKey`, 60)
      if (!templateKeys.has(categoryKey)) {
        throw new Error(`${rowWhere}.categoryKey 不属于任何组件分类：${categoryKey}`)
      }
      const category = requireString(row.category, `${rowWhere}.category`, 100)
      const name = requireString(row.name, `${rowWhere}.name`, 500, { allowEmpty: true })
      const spec = requireString(row.spec, `${rowWhere}.spec`, 2000, { allowEmpty: true })
      const unit = requireString(row.unit, `${rowWhere}.unit`, 30, { allowEmpty: true })
      const qty = row.qtyPerTower
      if (qty !== null) {
        if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) {
          throw new Error(`${rowWhere}.qtyPerTower 必须是不小于 0 的数字或 null`)
        }
        if (WHOLE_UNITS.has(unit.trim()) && !Number.isInteger(qty)) {
          throw new Error(`${rowWhere}.qtyPerTower 单位「${unit.trim()}」只能填整数`)
        }
      }
      const rowNote = requireString(row.note, `${rowWhere}.note`, 2000, { allowEmpty: true })
      totalRows += 1
      if (totalRows > MAX_MATERIAL_ROWS) throw new Error(`明细行总数超过 ${MAX_MATERIAL_ROWS} 行上限`)
      return {
        id: rowId,
        categoryKey,
        category,
        name,
        spec,
        unit,
        qtyPerTower: qty as number | null,
        note: rowNote
      }
    })

    return {
      id,
      modelCode,
      towerQty,
      status: status as TowersTower['status'],
      note,
      materials,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }
  })

  return {
    schemaVersion: 1,
    updatedAt: input.updatedAt,
    materialTemplates,
    towers
  }
}

/** data/towers.json 的落盘文本：2 空格缩进、UTF-8、LF、末尾换行（与现有文件一致） */
export function serializeTowersJson(doc: TowersDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

/** templates/data/towers-data.js 的落盘文本：与 tools/sync-data.mjs 逐字节一致 */
export function buildTowersDataJs(doc: TowersDocument): string {
  return `${TOWERS_DATA_JS_HEADER}${TOWERS_DATA_JS_PREFIX}${JSON.stringify(doc, null, 2)};\n`
}

export function hashContent(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

export interface ResolvedTowerSyncPaths {
  root: string
  jsonPath: string
  jsPath: string
  backupDir: string
}

function isInsideRoot(root: string, candidate: string): boolean {
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`
  return candidate.toLowerCase().startsWith(prefix.toLowerCase())
}

async function resolveFixedExistingFile(root: string, relativePath: string): Promise<string> {
  const candidate = path.join(root, ...relativePath.split('/'))
  let real: string
  try {
    real = await fs.realpath(candidate)
  } catch {
    throw new Error(`Skill 目录缺少 ${relativePath}`)
  }
  if (!isInsideRoot(root, real)) throw new Error(`拒绝写入：${relativePath} 指向 Skill 目录之外`)
  const info = await fs.stat(real).catch(() => null)
  if (!info || !info.isFile()) throw new Error(`${relativePath} 不是普通文件`)
  return real
}

/** 解析固定两个目标文件与备份目录；任何符号链接逃出 Skill 根目录都会被拒绝 */
export async function resolveTowerSyncPaths(skillDir: string): Promise<ResolvedTowerSyncPaths> {
  const rootInput = path.resolve(skillDir)
  let root: string
  try {
    root = await fs.realpath(rootInput)
  } catch {
    throw new Error(`未找到塔型资料库 Skill 目录：${rootInput}`)
  }
  const rootInfo = await fs.stat(root).catch(() => null)
  if (!rootInfo || !rootInfo.isDirectory()) throw new Error(`塔型资料库 Skill 路径不是文件夹：${rootInput}`)
  const jsonPath = await resolveFixedExistingFile(root, TOWERS_JSON_RELATIVE)
  const jsPath = await resolveFixedExistingFile(root, TOWERS_DATA_JS_RELATIVE)
  const backupDir = path.join(root, ...TOWERS_BACKUP_DIR_RELATIVE.split('/'))
  if (!isInsideRoot(root, backupDir)) throw new Error('拒绝写入：备份目录不在 Skill 目录内')
  return { root, jsonPath, jsPath, backupDir }
}

/** 读 data/towers.json 当前哈希、updatedAt 和校验后的完整数据（只读）；JSON 无法解析时抛错 */
export async function readTowersSyncSnapshot(skillDir: string): Promise<TowerLibrarySyncSnapshot> {
  const paths = await resolveTowerSyncPaths(skillDir)
  const raw = await fs.readFile(paths.jsonPath)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new Error('现有 data/towers.json 不是合法 JSON，请先修正该文件')
  }
  const updatedAt = isPlainObject(parsed) && typeof parsed.updatedAt === 'string' ? parsed.updatedAt : ''
  const validated = validateTowersDocument(parsed)
  return { hash: hashContent(raw), updatedAt, data: validated.ok ? validated.doc : null }
}

/** 读 data/towers.json 当前哈希与 updatedAt，供页面建立同步基线（只读） */
export async function readTowersSyncInfo(skillDir: string): Promise<TowerLibrarySyncInfo> {
  const { hash, updatedAt } = await readTowersSyncSnapshot(skillDir)
  return { hash, updatedAt }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0')
}

function backupFileName(date: Date): string {
  return (
    `towers-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}.json`
  )
}

function tempPathFor(targetPath: string): string {
  const dir = path.dirname(targetPath)
  const base = path.basename(targetPath)
  return path.join(dir, `.${base}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`)
}

async function removeQuietly(file: string): Promise<void> {
  await fs.rm(file, { force: true }).catch(() => undefined)
}

async function writeTempFile(targetPath: string, content: string): Promise<string> {
  const temp = tempPathFor(targetPath)
  try {
    const handle = await fs.open(temp, 'wx')
    try {
      await handle.writeFile(content, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    return temp
  } catch (error) {
    await removeQuietly(temp)
    throw error
  }
}

async function restoreFileAtomic(
  targetPath: string,
  content: Buffer,
  renameFile: (from: string, to: string) => Promise<void>
): Promise<void> {
  const temp = await writeTempFile(targetPath, content.toString('utf8'))
  try {
    await renameFile(temp, targetPath)
  } finally {
    await removeQuietly(temp)
  }
}

async function createBackupFile(paths: ResolvedTowerSyncPaths, originalBytes: Buffer): Promise<string> {
  await fs.mkdir(paths.backupDir, { recursive: true })
  const realBackupDir = await fs.realpath(paths.backupDir)
  if (!isInsideRoot(paths.root, realBackupDir)) throw new Error('备份目录指向 Skill 目录之外')
  const dirInfo = await fs.stat(realBackupDir).catch(() => null)
  if (!dirInfo || !dirInfo.isDirectory()) throw new Error('备份目录不可用')
  const baseName = backupFileName(new Date())
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const name = attempt === 0 ? baseName : baseName.replace(/\.json$/, `-${attempt}.json`)
    const file = path.join(realBackupDir, name)
    try {
      await fs.writeFile(file, originalBytes, { flag: 'wx' })
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === 'EEXIST') continue
      throw error
    }
  }
  throw new Error('生成备份文件名失败')
}

async function pruneBackups(backupDir: string, keep: number): Promise<void> {
  const names = (await fs.readdir(backupDir)).filter((name) => BACKUP_NAME_PATTERN.test(name))
  names.sort()
  const expired = names.slice(0, Math.max(0, names.length - keep))
  for (const name of expired) await removeQuietly(path.join(backupDir, name))
}

async function describeFileState(targetPath: string, oldHash: string, newHash: string): Promise<string> {
  try {
    const hash = hashContent(await fs.readFile(targetPath))
    if (hash === newHash) return `新版本（sha256 ${hash.slice(0, 12)}…）`
    if (hash === oldHash) return `旧版本（sha256 ${hash.slice(0, 12)}…）`
    return `内容既不是写入前也不是写入后（sha256 ${hash.slice(0, 12)}…）`
  } catch (error) {
    return `无法读取（${errorMessage(error)}）`
  }
}

const saveQueues = new Map<string, Promise<unknown>>()

/**
 * 把页面数据写回 Skill 的 data/towers.json 与 templates/data/towers-data.js。
 * 同一 Skill 目录的写入在主进程内串行排队，避免两次保存交错。
 * - 返回 { code: 'saved', ... }：两个文件都已替换并回读校验通过
 * - 返回 { code: 'conflict', ... }：data/towers.json 已被外部修改，未写入任何文件
 * - 抛错：校验失败 / 备份失败 / 替换失败（已回滚或明确报告两个文件实际状态）
 */
export function saveTowerLibraryData(
  skillDir: string,
  input: TowerLibrarySaveInput,
  hooks?: TowerLibrarySaveHooks
): Promise<TowerLibrarySaveResult> {
  const key = path.resolve(skillDir)
  const previous = saveQueues.get(key) ?? Promise.resolve()
  const run = previous.catch(() => undefined).then(() => runSaveTowerLibraryData(skillDir, input, hooks))
  saveQueues.set(key, run)
  void run
    .finally(() => {
      if (saveQueues.get(key) === run) saveQueues.delete(key)
    })
    .catch(() => undefined)
  return run
}

async function runSaveTowerLibraryData(
  skillDir: string,
  input: TowerLibrarySaveInput,
  hooks?: TowerLibrarySaveHooks
): Promise<TowerLibrarySaveResult> {
  const renameFile = hooks?.renameFile ?? fs.rename
  const baseHash = typeof input?.baseHash === 'string' ? input.baseHash.trim().toLowerCase() : ''
  if (!/^[0-9a-f]{64}$/.test(baseHash)) throw new Error('缺少有效的文件基线哈希（baseHash），已拒绝写入')

  const paths = await resolveTowerSyncPaths(skillDir)

  // 1) 读当前文件、校验基线与内容
  const currentBytes = await fs.readFile(paths.jsonPath)
  const currentHash = hashContent(currentBytes)
  let currentParsed: unknown
  try {
    currentParsed = JSON.parse(currentBytes.toString('utf8'))
  } catch {
    throw new Error('现有 data/towers.json 不是合法 JSON，已停止写入，请先修正该文件')
  }
  const currentUpdatedAt =
    isPlainObject(currentParsed) && typeof currentParsed.updatedAt === 'string' ? currentParsed.updatedAt : ''

  if (currentHash !== baseHash) {
    const validCurrent = validateTowersDocument(currentParsed)
    return {
      code: 'conflict',
      message: 'data/towers.json 在界面加载之后被外部修改过，本次未写入；请选择覆盖文件或采用文件数据',
      currentHash,
      currentUpdatedAt,
      currentData: validCurrent.ok ? validCurrent.doc : null
    }
  }

  const validated = validateTowersDocument(input?.data)
  if (!validated.ok) throw new Error(`数据校验未通过，未写入：${validated.message}`)
  const doc = validated.doc

  const jsonText = serializeTowersJson(doc)
  const jsText = buildTowersDataJs(doc)
  if (Buffer.byteLength(jsonText, 'utf8') > MAX_TOWERS_DOCUMENT_BYTES) {
    throw new Error('数据超过 2 MB 上限，未写入')
  }
  const newJsonHash = hashContent(jsonText)
  const newJsHash = hashContent(jsText)
  const oldJsHash = hashContent(await fs.readFile(paths.jsPath))

  // 2) 先写两个临时文件并回读校验；这一步失败原文件完全不动
  let jsonTemp = ''
  let jsTemp = ''
  try {
    jsonTemp = await writeTempFile(paths.jsonPath, jsonText)
    jsTemp = await writeTempFile(paths.jsPath, jsText)
    let checkJson: unknown
    try {
      checkJson = JSON.parse(await fs.readFile(jsonTemp, 'utf8'))
    } catch {
      throw new Error('临时 JSON 文件无法解析')
    }
    if (serializeTowersJson(checkJson as TowersDocument) !== jsonText) {
      throw new Error('临时 JSON 文件回读内容与待写入数据不一致')
    }
    if ((await fs.readFile(jsTemp, 'utf8')) !== jsText) {
      throw new Error('临时内嵌脚本回读内容与待写入数据不一致')
    }
  } catch (error) {
    if (jsonTemp) await removeQuietly(jsonTemp)
    if (jsTemp) await removeQuietly(jsTemp)
    throw new Error(`准备写入文件失败，原文件未改动：${errorMessage(error)}`)
  }

  // 3) 备份旧 data/towers.json；备份失败不进入替换
  let backupFile = ''
  try {
    backupFile = await createBackupFile(paths, currentBytes)
  } catch (error) {
    await removeQuietly(jsonTemp)
    await removeQuietly(jsTemp)
    throw new Error(`备份旧 data/towers.json 失败，未写入：${errorMessage(error)}`)
  }

  // 4) 依次替换两个目标文件；第二步失败则用备份回滚第一步
  try {
    await renameFile(jsonTemp, paths.jsonPath)
  } catch (error) {
    await removeQuietly(jsonTemp)
    await removeQuietly(jsTemp)
    throw new Error(`替换 data/towers.json 失败，两个文件均未改动：${errorMessage(error)}`)
  }
  jsonTemp = ''

  try {
    await renameFile(jsTemp, paths.jsPath)
  } catch (replaceError) {
    let rollbackError: unknown = null
    try {
      await restoreFileAtomic(paths.jsonPath, currentBytes, renameFile)
    } catch (error) {
      rollbackError = error
    }
    await removeQuietly(jsTemp)

    const jsonState = await describeFileState(paths.jsonPath, currentHash, newJsonHash)
    const jsState = await describeFileState(paths.jsPath, oldJsHash, newJsHash)
    if (!rollbackError && jsonState.startsWith('旧版本') && jsState.startsWith('旧版本')) {
      throw new Error(
        `替换 templates/data/towers-data.js 失败，已回滚 data/towers.json；` +
          `两个文件均为写入前旧版本。原因：${errorMessage(replaceError)}`
      )
    }
    throw new Error(
      `替换 templates/data/towers-data.js 失败且回滚未确认成功，请人工核对或运行 node tools/sync-data.mjs：` +
        `data/towers.json 当前为${jsonState}；templates/data/towers-data.js 当前为${jsState}。` +
        `失败原因：${errorMessage(replaceError)}` +
        `${rollbackError ? `；回滚错误：${errorMessage(rollbackError)}` : ''}`
    )
  }
  jsTemp = ''

  // 5) 成功后才清理过期备份并回读确认
  await pruneBackups(paths.backupDir, TOWERS_BACKUP_KEEP).catch(() => undefined)
  const finalJsonHash = hashContent(await fs.readFile(paths.jsonPath))
  const finalJsHash = hashContent(await fs.readFile(paths.jsPath))
  if (finalJsonHash !== newJsonHash || finalJsHash !== newJsHash) {
    const jsonState = await describeFileState(paths.jsonPath, currentHash, newJsonHash)
    const jsState = await describeFileState(paths.jsPath, oldJsHash, newJsHash)
    throw new Error(
      `写入后回读校验不一致：data/towers.json 当前为${jsonState}；templates/data/towers-data.js 当前为${jsState}`
    )
  }

  return {
    code: 'saved',
    hash: finalJsonHash,
    updatedAt: doc.updatedAt,
    backupFile: `${TOWERS_BACKUP_DIR_RELATIVE}/${path.basename(backupFile)}`
  }
}