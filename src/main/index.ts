import { existsSync, mkdirSync, readFileSync } from 'fs'
import { spawnSync } from 'child_process'
import path from 'path'
import { app, BrowserWindow, dialog, Menu, session } from 'electron'
import { closeDb, closeDbGracefully, getDb, initDb } from '@main/db'
import { registerAllIpc } from '@main/ipc/registerIpc'
import { ensureDailyBackup } from '@features/settings/main/backupService'
import { applyPendingRestore, RestoreApplyError } from '@features/settings/main/restoreService'
import { configureLibraryParser, startLibraryParser } from '@features/library/main/libraryParser'
import { configureLibraryImportJobs, recoverInterruptedImportJobs } from '@features/library/main/libraryImportJob'
import { scheduleLibraryMaintenance } from '@features/library/main/libraryMaintenance'
import { CHANNELS } from '@shared/channels'
import { flushAuditRetryQueue, onAuditStatusChange } from '@main/utils/auditLog'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { createMainWindow, focusMainWindow, isDevServerRuntime } from '@main/window'
import { registerSkillProtocolHandler, registerSkillSchemePrivileges, SKILL_SCHEME } from '@main/skillProtocol'
import {
  customProfile,
  describeCandidate,
  initializeStorageProfile,
  legacyProfile,
  persistChosenProfile,
  portableProfile,
  profileBlockReason,
  resolveStorageProfile
} from '@main/storage/storageProfile'
import type {
  StorageCandidate,
  StorageProfile,
  StorageResolveResult
} from '@main/storage/storageProfile'
import { inspectDbFile } from '@main/storage/storageInspect'
import { enterFatalMode, recordUnhandledRejection } from '@main/utils/fatalState'
import {
  getBackupDir,
  getDataDir,
  getDbDir,
  getLibraryStorageDir,
  getPortableRoot,
  getTempDir
} from '@main/utils/paths'

/**
 * 完整部署包模式：新电脑没有 G 盘时，把 G: 映射到部署包里的资料盘。
 * 资料盘里保留原来的 lc 目录结构，软件的所有 G 盘路径都能直接命中。
 */
function ensureDataDrive(): void {
  if (process.platform !== 'win32' || existsSync('G:\\')) return
  const config = path.join(getPortableRoot(), 'data-root.txt')
  try {
    if (!existsSync(config)) return
    const dataRoot = readFileSync(config, 'utf8').trim()
    if (!dataRoot || !existsSync(path.join(dataRoot, 'lc'))) {
      logger.warn(`资料盘配置无效：${dataRoot || '空'}`)
      return
    }
    const result = spawnSync('subst', ['G:', dataRoot], { windowsHide: true })
    if (result.status === 0) logger.info(`已将 G: 映射到资料盘：${dataRoot}`)
    else logger.warn(`映射 G: 失败：${result.stderr?.toString() ?? result.error?.message ?? ''}`)
  } catch (error) {
    logger.warn('读取资料盘配置失败', error)
  }
}

app.setName('CoolingPlatform')
app.setAppUserModelId('com.lctera.coolingplatform')
// Skill 模板页只读协议：必须在 app ready 之前登记协议权限
registerSkillSchemePrivileges()

/**
 * 把进程内唯一 StorageProfile 落实到目录创建、TEMP 与 Electron userData 路径。
 * 每次进程只调用一次，之后所有路径 getter 都返回同一组路径。
 */
function configureRuntimePaths(): void {
  const dataDir = getDataDir()
  const tempDir = getTempDir()
  for (const dir of [dataDir, getDbDir(), getBackupDir(), tempDir]) {
    mkdirSync(dir, { recursive: true })
  }
  process.env.TEMP = tempDir
  process.env.TMP = tempDir
  app.commandLine.appendSwitch('user-data-dir', dataDir)
  app.setPath('userData', dataDir)
  app.setPath('sessionData', path.join(dataDir, 'session'))
  app.setPath('temp', tempDir)
  app.setPath('logs', path.join(dataDir, 'logs'))
  app.setPath('crashDumps', path.join(dataDir, 'crash-dumps'))
}

ensureDataDrive()

// 冒烟构建才读取引导配置目录覆盖；正式构建 __KELDE_SMOKE__ 为 false，编译期消除，环境变量不会生效
const bootstrapDirOverride = __KELDE_SMOKE__ ? process.env.KELDE_BOOTSTRAP_DIR : undefined
let storageResult: StorageResolveResult = resolveStorageProfile({ inspectDb: inspectDbFile, bootstrapDirOverride })
let storageInitialized = false

if (storageResult.status === 'ready') {
  initializeStorageProfile(storageResult.profile)
  configureRuntimePaths()
  storageInitialized = true
}

/** 首次启动/新电脑：引导用户明确选择唯一数据位置；取消返回 null 并退出 */
async function promptFirstRun(): Promise<StorageProfile | null> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const legacyAvailable = existsSync('G:\\')
    const buttons: string[] = []
    const actions: ('legacy' | 'portable' | 'custom' | 'exit')[] = []
    if (legacyAvailable) {
      buttons.push('使用 G 盘默认位置')
      actions.push('legacy')
    }
    buttons.push('使用本机 AppData 位置')
    actions.push('portable')
    buttons.push('选择其他文件夹…')
    actions.push('custom')
    buttons.push('退出')
    actions.push('exit')
    const cancelId = buttons.length - 1
    const choice = dialog.showMessageBoxSync({
      type: 'question',
      title: '首次使用：选择数据存放位置',
      message: '请选择本平台保存数据库与备份的唯一位置（选择会记住，后续不会自动切换）',
      detail:
        'G 盘默认位置适合与旧版资料放在一起；本机 AppData 适合单机使用；\n' +
        '也可以选择其他磁盘上的文件夹。数据库、备份、临时文件会分目录存放。',
      buttons,
      defaultId: legacyAvailable ? 0 : 1,
      cancelId,
      noLink: true
    })
    const action = actions[choice] ?? 'exit'
    if (action === 'exit') return null
    let profile: StorageProfile
    if (action === 'legacy') {
      profile = legacyProfile()
    } else if (action === 'portable') {
      profile = portableProfile()
    } else {
      const picked = dialog.showOpenDialogSync({
        title: '选择数据存放文件夹',
        properties: ['openDirectory', 'createDirectory']
      })
      const dir = Array.isArray(picked) && picked.length > 0 ? picked[0] : null
      if (!dir) continue
      profile = customProfile(dir)
    }
    const reason = profileBlockReason(profile)
    if (reason) {
      dialog.showErrorBox('该位置不可用', reason)
      continue
    }
    return persistChosenProfile(profile, undefined, bootstrapDirOverride)
  }
  return null
}

/** 双库并存：展示两份库的路径/大小/更新时间/schema/关键表记录数，必须用户明确选择一个 */
function promptDualChoice(candidates: StorageCandidate[], message: string): StorageProfile | null {
  const legacy = candidates.find((item) => item.mode === 'legacy')
  const portable = candidates.find((item) => item.mode === 'portable')
  const buttons = ['使用旧版 G 盘目录', '使用本机 AppData 目录', '退出']
  const detail = candidates.map((item) => `· ${describeCandidate(item)}`).join('\n')
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: '发现两份数据库，请选择一份',
    message,
    detail: `${detail}\n\n未选中的那份库会原样保留，不会被覆盖或合并。`,
    buttons,
    defaultId: 0,
    cancelId: 2,
    noLink: true
  })
  if (choice === 0 && legacy) return persistChosenProfile(legacy.profile, portable?.profile.dbPath ?? null, bootstrapDirOverride)
  if (choice === 1 && portable) return persistChosenProfile(portable.profile, legacy?.profile.dbPath ?? null, bootstrapDirOverride)
  return null
}

/** 在创建窗口前完成 storage 引导（需要弹窗所以放在 app.whenReady 之后） */
async function ensureStorageReady(): Promise<boolean> {
  if (storageInitialized && storageResult.status === 'ready') return true
  if (storageResult.status === 'blocked') {
    dialog.showErrorBox('数据位置不可用，已停止启动', storageResult.message)
    return false
  }
  let chosen: StorageProfile | null = null
  if (storageResult.status === 'needs-choice') {
    chosen = promptDualChoice(storageResult.candidates, storageResult.message)
  } else if (storageResult.status === 'needs-first-run') {
    chosen = await promptFirstRun()
  }
  if (!chosen) {
    if (storageResult.status === 'needs-choice' || storageResult.status === 'needs-first-run') {
      logger.warn('用户未选择数据位置，程序退出，未创建任何新数据库')
    }
    return false
  }
  const blockReason = profileBlockReason(chosen)
  if (blockReason) {
    dialog.showErrorBox('数据位置不可用，已停止启动', blockReason)
    return false
  }
  initializeStorageProfile(chosen)
  configureRuntimePaths()
  storageInitialized = true
  storageResult = { status: 'ready', profile: chosen, source: 'stored' }
  return true
}

/**
 * 致命故障处理（TASK-06）：
 * uncaughtException 进入 fatal 状态 -> 阻断后续写操作 -> 带超时 checkpoint/close DB -> 提示用户并退出。
 * 使用 exit 而不是 quit，避免退出事件链里再次触发异常处理。
 */
let fatalHandling = false
async function handleFatalException(error: unknown): Promise<void> {
  if (fatalHandling) return
  fatalHandling = true
  enterFatalMode(error)
  logger.error('未捕获异常，进入 fatal 状态并准备安全退出', error)
  let finished = false
  const finish = (): void => {
    if (finished) return
    finished = true
    try {
      dialog.showErrorBox(
        '程序遇到严重错误',
        '为保护数据，程序已停止所有写入操作并退出。请重新启动程序；如反复出现，请把日志发给维护人员。'
      )
    } catch {
      /* 应用尚未 ready 时弹窗可能失败，直接退出 */
    }
    app.exit(1)
  }
  const fallbackTimer = setTimeout(finish, 6000)
  try {
    await closeDbGracefully(5000)
  } catch {
    /* 关闭失败也继续退出 */
  }
  clearTimeout(fallbackTimer)
  finish()
}

process.on('uncaughtException', (error) => {
  if (fatalHandling) {
    logger.error('fatal 退出过程中再次捕获异常（忽略）', error)
    return
  }
  void handleFatalException(error)
})
process.on('unhandledRejection', (reason) => {
  // 不按致命错误处理，只记录诊断，避免误杀进程
  const info = recordUnhandledRejection(reason)
  logger.error(`未处理的 Promise 拒绝（仅记录诊断，不退出；累计 ${info.count} 次）`, reason)
})

/** 渲染进程崩了要留痕并自动把界面拉回来，别让用户对着一张白屏 */
let rendererRestarts = 0

app.on('render-process-gone', (_event, contents, details) => {
  logger.error(`渲染进程异常退出：${details.reason}`, details)
  if (details.reason === 'clean-exit') return
  if (rendererRestarts >= 3) {
    logger.error('渲染进程反复崩溃，停止自动重启，请查看日志')
    return
  }
  rendererRestarts += 1
  try {
    if (!contents.isDestroyed()) contents.reload()
  } catch (error) {
    logger.error('重新加载界面失败', error)
  }
})

/** 资料库 Pending 恢复用：数据库里是否已有某个 storage_key 的记录（同步只读查询） */
function hasLibraryStorageKey(storageKey: string): boolean {
  const db = getDb()
  const normalized = storageKey.replaceAll('\\', '/')
  const file = db.prepare('SELECT 1 FROM library_files WHERE storage_key = ? LIMIT 1').get(normalized)
  if (file !== undefined) return true
  const version = db.prepare('SELECT 1 FROM library_file_versions WHERE storage_key = ? LIMIT 1').get(normalized)
  return version !== undefined
}

async function bootstrap(): Promise<void> {
  await app.whenReady()
  if (!(await ensureStorageReady())) {
    app.quit()
    return
  }
  logger.info('应用已就绪，开始初始化')
  // 只读 Skill 协议：把 cooling-tower-library 的 templates 目录实时映射给「工程资料库」页面
  registerSkillProtocolHandler()

  if (app.isPackaged && !isDevServerRuntime()) {
    Menu.setApplicationMenu(null)
    // 打包版加 CSP；如打包后出现白屏，可把 script-src 放宽为 'self' 'unsafe-inline' 再排查
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (details.url.startsWith(`${SKILL_SCHEME}:`)) {
        // Skill 页面的 CSP 由协议响应头按最小权限单独下发，这里不再叠加主程序 CSP
        callback({ responseHeaders: details.responseHeaders })
        return
      }
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; img-src 'self' data: https://th.wallhaven.cc https://w.wallhaven.cc; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:; connect-src 'self'; frame-src 'self' lctera-skill:"
          ]
        }
      })
    })
  }

  // 上次在设置页安排过「从备份恢复」的话，必须赶在 initDb 打开任何连接之前替换数据库
  const showStartupError = (title: string, detail: string): void => {
    if (typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__) {
      logger.error(`[smoke] ${title}: ${detail}`)
      return
    }
    dialog.showErrorBox(title, detail)
  }
  let restoredFile: string | null = null
  try {
    restoredFile = await applyPendingRestore()
  } catch (error) {
    logger.error('启动时执行数据恢复失败', error)
    if (error instanceof RestoreApplyError) {
      const detail = error.rolledBack
        ? `${error.message}\n\n已回滚到恢复前的数据，程序会使用原来的数据启动。`
        : `${error.message}\n\n当前实际处于本次恢复后的状态，尚未恢复到原数据；请先按上面给出的路径人工处理，再继续录入数据。`
      showStartupError('数据恢复没有成功', detail)
    } else {
      const message = error instanceof AppError ? error.message : '从备份恢复数据失败'
      showStartupError('数据恢复没有成功', `${message}\n\n请打开设置页的「运行日志」查看具体原因。`)
    }
  }

  // 初始化失败也要让窗口起来，用户至少能看到错误提示
  let dbReady = true
  try {
    await initDb()
  } catch (error) {
    dbReady = false
    logger.error('启动初始化失败（数据库）', error)
  }
  if (!dbReady) {
    showStartupError(
      '数据库没有打开成功',
      `程序能打开，但保存、新建这些操作都会失败。\n\n请把下面目录里最新的日志发给维护的人：\n${path.join(app.getPath('userData'), 'logs')}`
    )
  } else if (restoredFile) {
    // 等主窗口起来再弹，免得对话框出现在任务栏后面
    const restoredName = restoredFile
    setTimeout(() => {
      dialog
        .showMessageBox({
          type: 'info',
          title: '数据已恢复',
          message: `已从备份「${restoredName}」恢复数据。`,
          detail: '恢复前的数据已自动另存为一份完整的 pre-restore 安全备份（含数据库、受管资料库和收件箱附件），在设置页的备份列表里还能找到，可用于回退。',
          buttons: ['知道了']
        })
        .catch(() => undefined)
    }, 800)
  }

  // 上次进程没写进主审计文件的记录，启动时先补写；补写不了就保留队列并维持降级状态
  try {
    const replay = flushAuditRetryQueue()
    if (replay.replayed > 0 || replay.failed > 0) {
      logger.info(`启动审计补写：补写 ${replay.replayed} 条，失败 ${replay.failed} 条，剩余 ${replay.remaining} 条`)
    }
  } catch (error) {
    logger.error('启动时补写审计队列失败', error)
  }
  // 审计状态变化转发给渲染层做非阻断提示；渲染层启动时也会主动查询一次状态
  onAuditStatusChange((status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(CHANNELS.app.auditStatusChanged, status)
    }
  })

  // 备份已改为异步在线备份（不阻塞 UI）；仍放后台触发，别拖着首屏
  void ensureDailyBackup().catch((error) => logger.error('每日备份失败', error))
  // 软件常开不关时，每天首次启动的检查可能永远不再跑；每 6 小时补一次，失败也会重试
  setInterval(() => {
    void ensureDailyBackup().catch((error) => logger.error('定时备份失败', error))
  }, 6 * 60 * 60 * 1000)

  configureLibraryParser({
    getRootDir: getLibraryStorageDir,
    onUpdate: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(CHANNELS.library.parseUpdated, event)
      }
    },
    onLog: (message, error) => {
      if (error) logger.warn(message, error)
      else logger.info(message)
    }
  })
  registerAllIpc()
  configureLibraryImportJobs({
    onUpdate: (job) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(CHANNELS.library.importJobUpdated, job)
      }
    }
  })
  // 第 11 阶段：上次进程退出时仍在运行的批量导入任务改为暂停，等用户点「继续」断点续跑
  try {
    const interrupted = recoverInterruptedImportJobs()
    if (interrupted.length > 0) {
      logger.info(`资料库导入任务：${interrupted.length} 个上次未完成的任务已暂停，等待用户继续（${interrupted.map((job) => job.id).join(', ')}）`)
    }
  } catch (error) {
    logger.warn('恢复未完成导入任务状态失败', error)
  }
  startLibraryParser()
  const mainWindow = createMainWindow()
  // 仅冒烟构建：长时间自动彩排可把窗口移到屏幕外并隐藏任务栏按钮，避免占用桌面或被人为关闭；正式构建编译期消除
  if (typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ && process.env.KELDE_SMOKE_OFFSCREEN === '1') {
    mainWindow.setSkipTaskbar(true)
    mainWindow.setPosition(-3200, 0)
    mainWindow.once('ready-to-show', () => {
      if (!mainWindow.isDestroyed()) mainWindow.setPosition(-3200, 0)
    })
  }
  // 资料库暂存清理、Pending 登记恢复、健康扫描都放到窗口创建之后后台执行，不阻塞首屏（第 9.1 阶段）
  scheduleLibraryMaintenance({
    rootDir: getLibraryStorageDir(),
    isDbReady: () => dbReady,
    hasStorageKey: hasLibraryStorageKey,
    log: {
      info: (message) => logger.info(message),
      warn: (message, error) => logger.warn(message, error)
    }
  })

  // 验收截图专用（仅冒烟构建）：__KELDE_SMOKE__ 为 false 时分支与动态导入在编译期消除
  if (__KELDE_SMOKE__) {
    const planFile = process.env.KELDE_CAPTURE_PLAN
    if (planFile) {
      void import('@main/smoke/captureScreens')
        .then(({ captureScreens }) => captureScreens(mainWindow, planFile))
        .then(() => app.exit(0))
        .catch((error) => {
          logger.error('验收截图任务失败', error)
          app.exit(1)
        })
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // 禁止渲染层挂载 webview
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
    })
  })

  app.on('second-instance', () => {
    focusMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // 窗口都关完、进程退出前才关库。
  // 放 before-quit 的话，菜单退出会先关库，关窗拦截里渲染层最后的落库就写不进去了。
  app.on('will-quit', () => {
    closeDb()
  })

  void bootstrap()
}
logger.info('进程启动')