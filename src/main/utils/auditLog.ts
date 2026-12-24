import { randomUUID } from 'crypto'
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync
} from 'fs'
import path from 'path'
import { getActiveStorageProfile } from '@main/storage/storageProfile'
import { logger } from '@main/utils/logger'

/**
 * 轻量本地操作审计（第 9 阶段任务 D，第 9.1 阶段加固）：
 * - 主存储：dataDir/audit/audit-YYYY-MM-DD.jsonl，每条带唯一 id；
 * - 业务成功后审计写入失败时，不再向调用方抛错（避免把已成功的业务显示成失败），
 *   而是把原始记录原子写入 dataDir/audit/pending/<id>.json 补写队列，等下次写入或重启时补写；
 * - 补写队列一记录一文件、临时文件 fsync 后 rename：并发安全，进程中断不会留半截文件；
 * - 补写时按 id 查当天主审计文件去重：上次已补写但未来得及删队列文件的记录不会重复写入；
 * - 原始队列文件在补写成功前不修改、不删除，补写失败也不丢原始记录；
 * - 审计降级状态可通过 getAuditStatus() 随时查询，状态变化时通知监听方（主进程转发给渲染层做非阻断提示）；
 * - 不记录文件正文、密码、密钥；记录在写入前做敏感字段过滤。
 */

export interface AuditEntry {
  operation: string
  objectType?: string
  objectId?: string | null
  businessId?: string | null
  detail?: Record<string, unknown>
}

export interface AuditRecord extends AuditEntry {
  id: string
  at: string
  result: 'success' | 'failure'
  error?: string
  /** 补写成功的记录会带上补写时间 */
  replayedAt?: string
}

export interface AuditMetaFromResult {
  objectId?: string | null
  businessId?: string | null
  detail?: Record<string, unknown>
}

export interface AuditStatus {
  state: 'normal' | 'degraded'
  pendingCount: number
  lastError: string | null
  degradedSince: string | null
  lastReplayAt: string | null
  lastReplayResult: { replayed: number; failed: number } | null
}

interface QueuedAuditRecord extends AuditRecord {
  queuedAt: string
  queueError: string
}

let auditDirOverride: string | null = null
let degradedSince: string | null = null
let lastAuditError: string | null = null
let lastReplayAt: string | null = null
let lastReplayResult: { replayed: number; failed: number } | null = null
let lastBroadcastState: AuditStatus['state'] = 'normal'
let flushing = false
const statusListeners = new Set<(status: AuditStatus) => void>()

/** 测试专用：把审计写入指定隔离目录；传 null 恢复默认 */
export function setAuditDirOverrideForTest(dir: string | null): void {
  auditDirOverride = dir
}

/** 测试专用：清空内存里的降级/补写状态 */
export function resetAuditStateForTest(): void {
  degradedSince = null
  lastAuditError = null
  lastReplayAt = null
  lastReplayResult = null
  lastBroadcastState = 'normal'
  flushing = false
}

export function getAuditDir(): string | null {
  if (auditDirOverride) return auditDirOverride
  const profile = getActiveStorageProfile()
  if (!profile) return null
  return path.join(profile.dataDir, 'audit')
}

function pendingDir(dir: string): string {
  return path.join(dir, 'pending')
}

const SENSITIVE_KEY = /password|passwd|secret|token|apikey|api_key|privatekey|private_key|content|text|body/i

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (depth >= 3) return '[omitted]'
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitizeValue(item, depth + 1))
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) continue
      out[key] = sanitizeValue(item, depth + 1)
    }
    return out
  }
  return String(value)
}

function dayStamp(date: Date): string {
  const pad = (n: number): string => `${n}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function auditFilePath(dir: string, at: string): string {
  return path.join(dir, `audit-${dayStamp(new Date(at))}.jsonl`)
}

/** 固定字段顺序序列化，便于补写前按 id 去重 */
function serializeRecord(record: AuditRecord): string {
  const safe: AuditRecord = {
    id: record.id,
    at: record.at,
    operation: record.operation,
    objectType: record.objectType,
    objectId: record.objectId ?? null,
    businessId: record.businessId ?? null,
    detail: record.detail ? (sanitizeValue(record.detail) as Record<string, unknown>) : undefined,
    result: record.result,
    error: record.error,
    replayedAt: record.replayedAt
  }
  return JSON.stringify(safe)
}

/** 同步原子写：同目录唯一临时文件写入 + fsync + rename，任何一步失败清理临时文件并抛出 */
function writeFileAtomicSync(target: string, content: string): void {
  const temp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  let fd: number | null = null
  try {
    fd = openSync(temp, 'w')
    writeSync(fd, content, 0, 'utf8')
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(temp, target)
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        /* ignore */
      }
    }
    try {
      rmSync(temp, { force: true })
    } catch {
      /* ignore */
    }
    throw error
  }
}

function countPending(dir: string): number {
  try {
    return readdirSync(pendingDir(dir)).filter((name) => name.endsWith('.json')).length
  } catch {
    return 0
  }
}

function hasPendingRecords(dir: string): boolean {
  return countPending(dir) > 0
}

export function getAuditStatus(): AuditStatus {
  const dir = getAuditDir()
  const pendingCount = dir ? countPending(dir) : 0
  const degraded = pendingCount > 0 || degradedSince !== null
  return {
    state: degraded ? 'degraded' : 'normal',
    pendingCount,
    lastError: degraded ? lastAuditError : null,
    degradedSince: degraded ? degradedSince : null,
    lastReplayAt,
    lastReplayResult
  }
}

/** 订阅审计状态变化（降级 / 恢复）；返回取消订阅函数 */
export function onAuditStatusChange(listener: (status: AuditStatus) => void): () => void {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

function notifyStatusIfChanged(): void {
  const status = getAuditStatus()
  if (status.state === lastBroadcastState) return
  lastBroadcastState = status.state
  for (const listener of statusListeners) {
    try {
      listener(status)
    } catch (error) {
      logger.error('审计状态通知监听方失败', error)
    }
  }
}

/** 写入单条审计记录；未初始化 profile 的单元测试返回不写，生产环境写入失败直接抛错（由调用方走补写队列） */
export function writeAuditRecord(record: AuditRecord): string | null {
  const dir = getAuditDir()
  if (!dir) return null
  const file = auditFilePath(dir, record.at)
  try {
    mkdirSync(dir, { recursive: true })
    appendFileSync(file, `${serializeRecord(record)}\n`, 'utf8')
  } catch (error) {
    throw new Error(`审计记录写入失败：${errorMessage(error)}`)
  }
  // 主审计写入恢复后，顺手把积压的补写队列清掉
  if (hasPendingRecords(dir)) {
    try {
      flushAuditRetryQueue()
    } catch (error) {
      logger.error('补写审计队列失败', error)
    }
  }
  return file
}

function makeRecord(entry: AuditEntry, result: AuditRecord['result'], error?: string): AuditRecord {
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...entry,
    result,
    error
  }
}

export function auditSuccess(entry: AuditEntry): void {
  writeAuditRecord(makeRecord(entry, 'success'))
}

export function auditFailure(entry: AuditEntry, error: unknown): void {
  try {
    writeAuditRecord(makeRecord(entry, 'failure', errorMessage(error)))
  } catch (auditError) {
    // 操作本身已失败；失败审计写不进去时记录日志，不掩盖原始错误
    logger.error('审计失败记录写入失败', auditError)
  }
}

/**
 * 把业务已成功但审计没写进去的记录转入补写队列。
 * 队列写入同样失败时不抛错（业务已经提交，不能反过来让调用方以为业务失败），
 * 但必须保留明确日志和降级状态，不能静默吞掉。
 */
function queueAuditRecord(record: AuditRecord, cause: unknown): void {
  const message = errorMessage(cause)
  const describe = (text: string): string => (text.startsWith('审计记录写入失败') ? text : `审计记录写入失败：${text}`)
  lastAuditError = describe(message)
  const dir = getAuditDir()
  if (dir) {
    try {
      const queueDir = pendingDir(dir)
      mkdirSync(queueDir, { recursive: true })
      const queued: QueuedAuditRecord = {
        ...record,
        queuedAt: new Date().toISOString(),
        queueError: message
      }
      writeFileAtomicSync(path.join(queueDir, `${record.id}.json`), JSON.stringify(queued, null, 2))
    } catch (queueError) {
      lastAuditError = `${describe(message)}；补写队列也写入失败：${errorMessage(queueError)}`
      logger.error('审计补写队列写入失败，这条审计记录未能落盘', queueError)
    }
  }
  if (degradedSince === null) degradedSince = new Date().toISOString()
  logger.error(`业务操作已成功，但审计记录写入失败，已转入补写队列：${record.operation}`, cause)
  notifyStatusIfChanged()
}

function readQueuedRecord(file: string): AuditRecord | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<AuditRecord>
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      parsed.id.length === 0 ||
      typeof parsed.operation !== 'string' ||
      typeof parsed.at !== 'string' ||
      (parsed.result !== 'success' && parsed.result !== 'failure')
    ) {
      return null
    }
    return parsed as AuditRecord
  } catch {
    return null
  }
}

function isRecordAlreadyAppended(dir: string, record: AuditRecord): boolean {
  const file = auditFilePath(dir, record.at)
  try {
    if (!existsSync(file)) return false
    return readFileSync(file, 'utf8').includes(`"id":${JSON.stringify(record.id)}`)
  } catch {
    return false
  }
}

/**
 * 补写队列：逐条把原始记录补写回主审计文件，成功后删除对应队列文件。
 * - 幂等：已补写但未来得及删队列文件的记录按 id 去重后直接清理，不重复写入；
 * - 失败：原始队列文件原样保留，不修改不删除，等待下次补写或人工处理；
 * - 队列清空后恢复 normal 状态并记录补写结果。
 */
export function flushAuditRetryQueue(): { replayed: number; failed: number; remaining: number } {
  const dir = getAuditDir()
  if (!dir) return { replayed: 0, failed: 0, remaining: 0 }
  if (flushing) return { replayed: 0, failed: 0, remaining: countPending(dir) }
  flushing = true
  let replayed = 0
  let failed = 0
  try {
    const queueDir = pendingDir(dir)
    let names: string[] = []
    try {
      names = readdirSync(queueDir)
        .filter((name) => name.endsWith('.json'))
        .sort()
    } catch {
      names = []
    }
    for (const name of names) {
      const file = path.join(queueDir, name)
      const record = readQueuedRecord(file)
      if (!record) {
        failed += 1
        lastAuditError = `补写队列中的记录文件无法解析，已保留现场：${name}`
        continue
      }
      try {
        if (!isRecordAlreadyAppended(dir, record)) {
          mkdirSync(dir, { recursive: true })
          appendFileSync(auditFilePath(dir, record.at), `${serializeRecord({ ...record, replayedAt: new Date().toISOString() })}\n`, 'utf8')
        }
        rmSync(file, { force: true })
        replayed += 1
      } catch (error) {
        failed += 1
        lastAuditError = `审计补写失败：${errorMessage(error)}`
      }
    }
  } finally {
    flushing = false
  }
  const remaining = countPending(dir)
  if (replayed > 0 || failed > 0) {
    lastReplayAt = new Date().toISOString()
    lastReplayResult = { replayed, failed }
  }
  if (remaining === 0) {
    const hadProblem = degradedSince !== null || lastAuditError !== null || lastBroadcastState === 'degraded'
    if (hadProblem || replayed > 0 || failed > 0) {
      degradedSince = null
      lastAuditError = null
      logger.info(`审计补写队列已清空：补写 ${replayed} 条，失败 ${failed} 条，审计状态恢复正常`)
    }
  } else if (degradedSince === null) {
    degradedSince = new Date().toISOString()
  }
  notifyStatusIfChanged()
  return { replayed, failed, remaining }
}

function mergeEntry(entry: AuditEntry, meta?: AuditMetaFromResult): AuditEntry {
  if (!meta) return entry
  return {
    ...entry,
    objectId: meta.objectId ?? entry.objectId,
    businessId: meta.businessId ?? entry.businessId,
    detail: entry.detail || meta.detail ? { ...entry.detail, ...meta.detail } : undefined
  }
}

function recordSuccessSafely(entry: AuditEntry, meta?: AuditMetaFromResult): void {
  const merged = mergeEntry(entry, meta)
  const record = makeRecord(merged, 'success')
  try {
    writeAuditRecord(record)
  } catch (error) {
    queueAuditRecord(record, error)
  }
}

function metaSafely<T>(metaFromResult: ((result: T) => AuditMetaFromResult) | undefined, result: T): AuditMetaFromResult | undefined {
  if (!metaFromResult) return undefined
  try {
    return metaFromResult(result)
  } catch (error) {
    logger.error('提取审计附加信息失败（不影响业务结果）', error)
    return undefined
  }
}

export function withAuditSync<T>(
  entry: AuditEntry,
  run: () => T,
  metaFromResult?: (result: T) => AuditMetaFromResult
): T {
  let result: T
  try {
    result = run()
  } catch (error) {
    auditFailure(entry, error)
    throw error
  }
  // 业务已经提交完成：审计结果单独处理，绝不能因为审计写失败让调用方以为业务失败
  recordSuccessSafely(entry, metaSafely(metaFromResult, result))
  return result
}

export async function withAuditAsync<T>(
  entry: AuditEntry,
  run: () => Promise<T>,
  metaFromResult?: (result: T) => AuditMetaFromResult
): Promise<T> {
  let result: T
  try {
    result = await run()
  } catch (error) {
    auditFailure(entry, error)
    throw error
  }
  recordSuccessSafely(entry, metaSafely(metaFromResult, result))
  return result
}