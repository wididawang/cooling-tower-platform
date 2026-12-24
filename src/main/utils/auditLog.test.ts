import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  flushAuditRetryQueue,
  getAuditStatus,
  onAuditStatusChange,
  resetAuditStateForTest,
  setAuditDirOverrideForTest,
  withAuditAsync,
  withAuditSync
} from './auditLog'
import type { AuditStatus } from './auditLog'

let dir: string
let auditDir: string

function todayStamp(): string {
  const now = new Date()
  const pad = (n: number): string => `${n}`.padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function mainAuditFile(): string {
  return path.join(auditDir, `audit-${todayStamp()}.jsonl`)
}

function readLines(): Array<Record<string, unknown>> {
  const file = mainAuditFile()
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

function pendingFiles(): string[] {
  const queue = path.join(auditDir, 'pending')
  if (!existsSync(queue)) return []
  return readdirSync(queue).filter((name) => name.endsWith('.json'))
}

/** 把当天主审计文件位置占成目录，让 appendFileSync 必然失败，但补写队列目录仍可写 */
function blockMainAuditFile(): () => void {
  const blocker = mainAuditFile()
  mkdirSync(blocker, { recursive: true })
  writeFileSync(path.join(blocker, 'blocker.txt'), 'x', 'utf8')
  return () => rmSync(blocker, { recursive: true, force: true })
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-audit-log-'))
  auditDir = path.join(dir, 'audit')
  setAuditDirOverrideForTest(auditDir)
  resetAuditStateForTest()
})

afterEach(() => {
  setAuditDirOverrideForTest(null)
  resetAuditStateForTest()
  rmSync(dir, { recursive: true, force: true })
})

describe('个人操作审计：主写入与敏感字段过滤', () => {
  it('成功/失败都写入 JSONL，包含唯一 id、操作、对象ID、关联业务ID、结果与失败原因，并过滤敏感字段', async () => {
    const result = await withAuditAsync(
      {
        operation: 'library.file.import',
        objectType: 'library_file',
        businessId: 'folder-1',
        detail: { name: '规范.txt', password: 'p@ss', text: '文件正文不应记录', content: '正文', secretToken: 'abc' }
      },
      async () => ({ fileId: 'file-1' }),
      (value) => ({ objectId: value.fileId, detail: { size: 123 } })
    )
    expect(result.fileId).toBe('file-1')

    expect(() =>
      withAuditSync({ operation: 'library.file.rename', objectType: 'library_file', objectId: 'file-1' }, () => {
        throw new Error('名称重复')
      })
    ).toThrow(/名称重复/)

    const lines = readLines()
    expect(lines).toHaveLength(2)
    expect(typeof lines[0]!.id).toBe('string')
    expect(lines[0]!.id).not.toBe(lines[1]!.id)
    expect(lines[0]).toMatchObject({
      operation: 'library.file.import',
      objectType: 'library_file',
      objectId: 'file-1',
      businessId: 'folder-1',
      result: 'success'
    })
    const firstDetail = lines[0]!.detail as Record<string, unknown>
    expect(firstDetail).toMatchObject({ name: '规范.txt', size: 123 })
    expect(firstDetail.password).toBeUndefined()
    expect(firstDetail.text).toBeUndefined()
    expect(firstDetail.content).toBeUndefined()
    expect(firstDetail.secretToken).toBeUndefined()
    expect(lines[1]).toMatchObject({
      operation: 'library.file.rename',
      objectId: 'file-1',
      result: 'failure',
      error: '名称重复'
    })
    expect(getAuditStatus().state).toBe('normal')
    expect(pendingFiles()).toEqual([])
  })

  it('业务成功后审计写入失败：不抛错、业务结果照常返回，记录进入补写队列且状态可查询', () => {
    const unblock = blockMainAuditFile()
    let ran = false
    const value = withAuditSync({ operation: 'order.create', objectType: 'customer_order', businessId: 'cfg-1' }, () => {
      ran = true
      return 'done'
    })
    expect(value).toBe('done')
    expect(ran).toBe(true)

    // 状态可随时查询，不依赖一次性事件
    const status = getAuditStatus()
    expect(status.state).toBe('degraded')
    expect(status.pendingCount).toBe(1)
    expect(status.lastError).toContain('审计记录写入失败')
    expect(status.degradedSince).not.toBeNull()

    // 补写队列里保留的是原始审计记录（未改动的 operation 与结果）
    const files = pendingFiles()
    expect(files).toHaveLength(1)
    const queued = JSON.parse(readFileSync(path.join(auditDir, 'pending', files[0]!), 'utf8')) as Record<string, unknown>
    expect(queued).toMatchObject({ operation: 'order.create', objectType: 'customer_order', businessId: 'cfg-1', result: 'success' })
    expect(typeof queued.id).toBe('string')
    unblock()
  })

  it('审计主文件和补写队列都写不进去时仍不抛错，但保留明确日志状态（degraded）不静默忽略', () => {
    const blocked = path.join(dir, 'blocked')
    writeFileSync(blocked, 'not-a-directory', 'utf8')
    setAuditDirOverrideForTest(path.join(blocked, 'audit'))
    let ran = false
    expect(() =>
      withAuditSync({ operation: 'test.op', objectType: 'test', objectId: '1' }, () => {
        ran = true
        return 'done'
      })
    ).not.toThrow()
    expect(ran).toBe(true)
    const status = getAuditStatus()
    expect(status.state).toBe('degraded')
    expect(status.lastError).toContain('补写队列')
    expect(existsSync(path.join(blocked, 'audit'))).toBe(false)
  })

  it('未配置隔离目录且无存储 profile 时，不向真实目录写审计文件', () => {
    setAuditDirOverrideForTest(null)
    const before = process.cwd()
    expect(() => withAuditSync({ operation: 'test.noop' }, () => 'ok')).not.toThrow()
    expect(existsSync(path.join(before, 'audit'))).toBe(false)
  })
})

describe('审计补写队列：恢复、去重、并发与损坏现场保护', () => {
  it('主审计恢复后补写成功：记录带补写时间写回主文件，队列清空，状态恢复正常并记录补写结果', () => {
    const unblock = blockMainAuditFile()
    withAuditSync({ operation: 'order.create', objectType: 'customer_order', businessId: 'cfg-1' }, () => 'ok')
    const queuedBefore = pendingFiles()
    expect(queuedBefore).toHaveLength(1)
    const queuedId = (JSON.parse(readFileSync(path.join(auditDir, 'pending', queuedBefore[0]!), 'utf8')) as { id: string }).id
    unblock()

    const replay = flushAuditRetryQueue()
    expect(replay).toEqual({ replayed: 1, failed: 0, remaining: 0 })
    const lines = readLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ id: queuedId, operation: 'order.create', result: 'success' })
    expect(typeof lines[0]!.replayedAt).toBe('string')
    expect(pendingFiles()).toEqual([])

    const status = getAuditStatus()
    expect(status.state).toBe('normal')
    expect(status.pendingCount).toBe(0)
    expect(status.lastError).toBeNull()
    expect(status.degradedSince).toBeNull()
    expect(status.lastReplayResult).toEqual({ replayed: 1, failed: 0 })
    expect(status.lastReplayAt).not.toBeNull()
  })

  it('重复补写幂等：上次已补写成功但队列文件没来得及删时按 id 去重，不重复写主文件', () => {
    const unblock = blockMainAuditFile()
    withAuditSync({ operation: 'order.confirm', objectType: 'customer_order', objectId: 'o-1' }, () => 'ok')
    const name = pendingFiles()[0]!
    const queuedText = readFileSync(path.join(auditDir, 'pending', name), 'utf8')
    unblock()
    expect(flushAuditRetryQueue()).toEqual({ replayed: 1, failed: 0, remaining: 0 })
    expect(readLines()).toHaveLength(1)

    // 模拟“补写成功、删除队列文件前进程退出”：队列文件仍在
    mkdirSync(path.join(auditDir, 'pending'), { recursive: true })
    writeFileSync(path.join(auditDir, 'pending', name), queuedText, 'utf8')
    const second = flushAuditRetryQueue()
    expect(second).toEqual({ replayed: 1, failed: 0, remaining: 0 })
    const lines = readLines()
    expect(lines).toHaveLength(1)
    const id = (JSON.parse(queuedText) as { id: string }).id
    expect(readFileSync(mainAuditFile(), 'utf8').split(`"id":"${id}"`).length - 1).toBe(1)

    // 再次执行没有新队列，重复调用结果稳定
    expect(flushAuditRetryQueue()).toEqual({ replayed: 0, failed: 0, remaining: 0 })
  })

  it('并发写入：多条成功业务同时审计失败时各自入队不互相覆盖，恢复后全部补写', async () => {
    const unblock = blockMainAuditFile()
    await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        withAuditAsync({ operation: 'order.create', objectType: 'customer_order', objectId: `order-${index}` }, async () => index)
      )
    )
    expect(pendingFiles()).toHaveLength(6)
    expect(getAuditStatus().pendingCount).toBe(6)
    unblock()
    const replay = flushAuditRetryQueue()
    expect(replay).toEqual({ replayed: 6, failed: 0, remaining: 0 })
    const lines = readLines()
    expect(lines).toHaveLength(6)
    expect(new Set(lines.map((line) => line.id)).size).toBe(6)
    expect(getAuditStatus().state).toBe('normal')
  })

  it('队列中有无法解析的损坏记录时不删除、不丢弃，保留现场并维持降级状态', () => {
    mkdirSync(path.join(auditDir, 'pending'), { recursive: true })
    const badFile = path.join(auditDir, 'pending', 'broken.json')
    writeFileSync(badFile, '{"operation": "order.create", "at": ', 'utf8')
    const replay = flushAuditRetryQueue()
    expect(replay).toEqual({ replayed: 0, failed: 1, remaining: 1 })
    expect(existsSync(badFile)).toBe(true)
    expect(readFileSync(badFile, 'utf8')).toBe('{"operation": "order.create", "at": ')
    const status = getAuditStatus()
    expect(status.state).toBe('degraded')
    expect(status.pendingCount).toBe(1)
    expect(status.lastError).toContain('无法解析')
  })

  it('补写失败时原始队列文件保持原样；随后成功写入主审计会顺手触发补写并恢复状态', () => {
    // 先制造一条队列记录：主文件被占成目录
    const unblock = blockMainAuditFile()
    withAuditSync({ operation: 'library.file.rename', objectType: 'library_file', objectId: 'f-1' }, () => 'ok')
    const name = pendingFiles()[0]!
    const original = readFileSync(path.join(auditDir, 'pending', name), 'utf8')
    // 主文件仍被占：直接补写会失败，原始队列记录不变
    const failedReplay = flushAuditRetryQueue()
    expect(failedReplay).toEqual({ replayed: 0, failed: 1, remaining: 1 })
    expect(readFileSync(path.join(auditDir, 'pending', name), 'utf8')).toBe(original)
    expect(getAuditStatus().state).toBe('degraded')
    // 恢复主文件后，下一次正常审计写入会自动把积压队列补写掉
    unblock()
    withAuditSync({ operation: 'library.file.move', objectType: 'library_file', objectId: 'f-1' }, () => 'ok')
    expect(pendingFiles()).toEqual([])
    const lines = readLines()
    expect(lines.map((line) => line.operation)).toEqual(['library.file.move', 'library.file.rename'])
    expect(typeof lines[1]!.replayedAt).toBe('string')
    expect(getAuditStatus().state).toBe('normal')
  })

  it('审计状态变化会通知监听方：先降级后恢复', () => {
    const seen: AuditStatus['state'][] = []
    const off = onAuditStatusChange((status) => seen.push(status.state))
    const unblock = blockMainAuditFile()
    withAuditSync({ operation: 'order.cancel', objectType: 'customer_order', objectId: 'o-1' }, () => 'ok')
    expect(seen).toEqual(['degraded'])
    unblock()
    flushAuditRetryQueue()
    expect(seen).toEqual(['degraded', 'normal'])
    off()
  })
})