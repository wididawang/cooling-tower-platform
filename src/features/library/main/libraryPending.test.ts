import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginLibraryPendingTask,
  completeLibraryPendingTask,
  libraryPendingDir,
  listLibraryPendingTasks,
  markLibraryPendingPlaced,
  reconcileLibraryPendingTasks
} from './libraryPending'
import { resolveStoragePath } from './libraryPaths'

let dir: string
let rootDir: string

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-library-pending-'))
  rootDir = path.join(dir, 'library')
  mkdirSync(rootDir, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const FILE_ID = '12345678-abcd-1234-abcd-1234567890ab'

describe('第 9.1 阶段：资料库文件 Pending 登记', () => {
  it('复制开始前建立唯一 taskId 的登记，落位后置为 placed，数据库提交后清理', async () => {
    const task = await beginLibraryPendingTask({
      rootDir,
      operation: 'import',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey: `files/${FILE_ID}/v1.txt`,
      folderId: 'folder-1'
    })
    expect(task.taskId).toMatch(/^[0-9a-f-]{36}$/)
    expect(task).toMatchObject({
      version: 1,
      operation: 'import',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey: `files/${FILE_ID}/v1.txt`,
      folderId: 'folder-1',
      state: 'writing',
      pid: process.pid
    })
    expect(existsSync(path.join(libraryPendingDir(rootDir), `${task.taskId}.json`))).toBe(true)

    await markLibraryPendingPlaced(rootDir, task.taskId)
    const placed = await listLibraryPendingTasks(rootDir)
    expect(placed).toHaveLength(1)
    expect(placed[0]!.task).toMatchObject({ taskId: task.taskId, state: 'placed' })

    await completeLibraryPendingTask(rootDir, task.taskId)
    expect(await listLibraryPendingTasks(rootDir)).toEqual([])
    expect(readdirSync(libraryPendingDir(rootDir))).toEqual([])
  })

  it('数据库已有对应记录：清理登记，不动受管文件', async () => {
    const storageKey = `files/${FILE_ID}/v1.txt`
    const target = resolveStoragePath(storageKey, rootDir)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, 'committed-content', 'utf8')
    const task = await beginLibraryPendingTask({
      rootDir,
      operation: 'import',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey,
      folderId: 'folder-1'
    })
    await markLibraryPendingPlaced(rootDir, task.taskId)

    const result = await reconcileLibraryPendingTasks(rootDir, (key) => key === storageKey)
    expect(result).toMatchObject({ cleaned: 1, unclaimed: [], anomalies: [] })
    expect(await listLibraryPendingTasks(rootDir)).toEqual([])
    expect(existsSync(target)).toBe(true)
  })

  it('数据库没有记录但文件已落位：标记为待认领，只报告不自动入库不自动删除，重复执行幂等', async () => {
    const storageKey = `files/${FILE_ID}/v1.txt`
    const target = resolveStoragePath(storageKey, rootDir)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, 'placed-not-committed', 'utf8')
    const task = await beginLibraryPendingTask({
      rootDir,
      operation: 'version-upgrade',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey,
      folderId: null
    })
    await markLibraryPendingPlaced(rootDir, task.taskId)

    const first = await reconcileLibraryPendingTasks(rootDir, () => false)
    expect(first.cleaned).toBe(0)
    expect(first.anomalies).toEqual([])
    expect(first.unclaimed).toHaveLength(1)
    expect(first.unclaimed[0]).toMatchObject({ taskId: task.taskId, storageKey, state: 'unclaimed' })
    // 登记和文件都保留，等待人工确认
    expect(existsSync(path.join(libraryPendingDir(rootDir), `${task.taskId}.json`))).toBe(true)
    expect(existsSync(target)).toBe(true)
    expect((await listLibraryPendingTasks(rootDir))[0]!.task?.state).toBe('unclaimed')

    // 重复启动：结果不变，不重复报告已清理
    const second = await reconcileLibraryPendingTasks(rootDir, () => false)
    expect(second.cleaned).toBe(0)
    expect(second.unclaimed.map((item) => item.taskId)).toEqual([task.taskId])
    expect(second.anomalies).toEqual([])

    // 之后如果数据库补上了记录（例如人工处理完成），下次启动自动清理登记
    const third = await reconcileLibraryPendingTasks(rootDir, () => true)
    expect(third.cleaned).toBe(1)
    expect(third.unclaimed).toEqual([])
    expect(await listLibraryPendingTasks(rootDir)).toEqual([])
    expect(existsSync(target)).toBe(true)
  })

  it('目标文件不存在：清理无效登记', async () => {
    const task = await beginLibraryPendingTask({
      rootDir,
      operation: 'copy',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey: `files/${FILE_ID}/v1.txt`,
      folderId: 'folder-1'
    })
    const result = await reconcileLibraryPendingTasks(rootDir, () => false)
    expect(result).toMatchObject({ cleaned: 1, unclaimed: [], anomalies: [] })
    expect(existsSync(path.join(libraryPendingDir(rootDir), `${task.taskId}.json`))).toBe(false)
  })

  it('原子写中断遗留的隐藏临时文件（.pending/.*.tmp）被清理，不当作异常长期保留', async () => {
    const pendingDir = libraryPendingDir(rootDir)
    mkdirSync(pendingDir, { recursive: true })
    const tmp = path.join(pendingDir, '.task.json.12345.1798084473584.aea594d1.tmp')
    writeFileSync(tmp, '{"version":1,"task', 'utf8')
    const result = await reconcileLibraryPendingTasks(rootDir, () => false)
    expect(result).toMatchObject({ cleaned: 1, unclaimed: [], anomalies: [] })
    expect(existsSync(tmp)).toBe(false)
  })

  it('登记文件损坏或内容不完整：保留现场并记为异常，不删除', async () => {
    const pendingDir = libraryPendingDir(rootDir)
    mkdirSync(pendingDir, { recursive: true })
    const broken = path.join(pendingDir, 'broken.json')
    const incomplete = path.join(pendingDir, 'incomplete.json')
    writeFileSync(broken, '{"version":1,"taskId":', 'utf8')
    writeFileSync(incomplete, JSON.stringify({ version: 1, taskId: 't-1', state: 'writing' }), 'utf8')
    const entries = await listLibraryPendingTasks(rootDir)
    expect(entries).toHaveLength(2)
    expect(entries.every((entry) => entry.task === null)).toBe(true)

    const result = await reconcileLibraryPendingTasks(rootDir, () => true)
    expect(result.cleaned).toBe(0)
    expect(result.unclaimed).toEqual([])
    expect(result.anomalies).toHaveLength(2)
    expect(existsSync(broken)).toBe(true)
    expect(existsSync(incomplete)).toBe(true)
  })

  it('数据库查询失败时无法判断归属：保留登记和文件并按异常记录，不清理不标记', async () => {
    const storageKey = `files/${FILE_ID}/v1.txt`
    const target = resolveStoragePath(storageKey, rootDir)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, 'content', 'utf8')
    const task = await beginLibraryPendingTask({
      rootDir,
      operation: 'import',
      fileId: FILE_ID,
      versionNumber: 1,
      storageKey,
      folderId: 'folder-1'
    })
    const result = await reconcileLibraryPendingTasks(rootDir, () => {
      throw new Error('database is locked')
    })
    expect(result.cleaned).toBe(0)
    expect(result.unclaimed).toEqual([])
    expect(result.anomalies).toHaveLength(1)
    expect(result.anomalies[0]!.reason).toContain('保留现场')
    expect((await listLibraryPendingTasks(rootDir))[0]!.task).toMatchObject({ taskId: task.taskId, state: 'writing' })
    expect(existsSync(target)).toBe(true)
  })
})