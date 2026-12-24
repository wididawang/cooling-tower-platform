import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import path from 'path'
import { AppError } from '@main/utils/result'
import { buildFileStorageKey, extensionFromFileName, resolveStoragePath } from './libraryPaths'
import {
  getFolder,
  getLibraryFile,
  getLibraryFileContentState,
  getLibraryFileVersions,
  findDuplicateFilesByChecksum,
  registerImportedFile,
  createFolder,
  renameFolder,
  moveFolder,
  deleteFolder,
  renameLibraryFile,
  moveLibraryFile,
  deleteLibraryFile,
  restoreLibraryFile,
  addLibraryFileVersion,
  addFolderBinding,
  listBoundFolders,
  listFilesByConfigurationId,
  removeFolderBinding,
  replaceFolderBindings,
  updateFolderBindingOptions
} from './libraryRepo'
import type { ConfigurationLibraryFileRecord } from './libraryRepo'
import {
  assertStoredFileValid,
  copyStoredFileToNew,
  exportStoredFileToPath,
  readDerivedText,
  readStoredFileBuffer,
  removeStoredFileQuietly,
  storeImportedFile
} from './libraryStorage'
import { enqueueLibraryParse, unsupportedReasonForExtension } from './libraryParser'
import {
  beginLibraryPendingTask,
  completeLibraryPendingTask,
  markLibraryPendingPlaced
} from './libraryPending'
import { refreshLibrarySearchNames, removeLibrarySearchFile, syncLibrarySearchFile } from './librarySearch'
import { withAuditAsync, withAuditSync } from '@main/utils/auditLog'
import type {
  ConfigurationBoundFolder,
  ConfigurationLibraryContext,
  ConfigurationLibraryFile,
  ConfigurationLibrarySkippedFile,
  ConfigurationLibraryTextResult,
  DeleteFolderResult,
  LibraryFile,
  LibraryFilePreview,
  LibraryFolder,
  LibraryImportResult,
  StoredLibraryFile
} from '../types'

/**
 * 资料库业务服务层（主进程）：
 * - 统一串起受管存储（libraryStorage）+ 元数据仓库（libraryRepo）+ 解析队列（libraryParser）；
 * - 导入/复制/新版本采用「先落盘再入库」；入库失败则清理刚生成的受管副本，避免留下半成品；
 * - 文件删除始终保持软删除；所有读取只使用受管存储内的相对 storage_key，不接受渲染层传入受管路径。
 */

export const MAX_IMAGE_PREVIEW_BYTES = 20 * 1024 * 1024
export const MAX_PREVIEW_CHARS = 200_000

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'])
const PREVIEWABLE_TEXT_EXTENSIONS = new Set(['pdf', 'docx', 'xlsx', 'xlsm', 'pptx', 'txt', 'md', 'markdown', 'csv', 'json', 'log', 'xml', 'ini', 'yaml', 'yml'])

function isInsideRoot(rootDir: string, targetPath: string): boolean {
  const root = path.resolve(rootDir)
  const target = path.resolve(targetPath)
  const rel = path.relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function cleanSourcePath(raw: string): string {
  const text = (raw ?? '').trim()
  if (!text) throw new AppError('导入文件路径不能为空')
  if (text.includes('\0')) throw new AppError('导入文件路径不合法')
  return path.resolve(text)
}

/** 仅冒烟构建支持在导入/复制/版本升级关键窗口强制终止进程，用于真实进程终止与重启测试；正式构建编译期消除 */
function smokeLibraryCrashAt(point: string): void {
  if (typeof __KELDE_SMOKE__ !== 'undefined' && __KELDE_SMOKE__ && process.env.KELDE_SMOKE_LIBRARY_CRASH_AT === point) {
    process.kill(process.pid, 'SIGKILL')
  }
}

/** 导入单个文件到当前文件夹：复制到受管存储、校验大小与 SHA-256、入库、写入解析任务 */
export async function importLibraryFile(
  input: { folderId: string; sourcePath: string },
  rootDir: string
): Promise<LibraryImportResult> {
  return withAuditAsync(
    { operation: 'library.file.import', objectType: 'library_file', businessId: input.folderId },
    () => importLibraryFileCore(input, rootDir),
    (result) => ({
      objectId: result.file.id,
      businessId: result.file.folderId,
      detail: { name: result.file.name, extension: result.file.extension, size: result.file.fileSize, duplicateOf: result.duplicateOf.map((item) => item.fileId), renamed: result.renamed }
    })
  )
}

async function importLibraryFileCore(
  input: { folderId: string; sourcePath: string },
  rootDir: string
): Promise<LibraryImportResult> {
  const folder = getFolder(input.folderId)
  const sourcePath = cleanSourcePath(input.sourcePath)
  if (isInsideRoot(rootDir, sourcePath)) {
    throw new AppError('不能从资料库受管存储目录导入文件，请选择外部原始文件')
  }
  let info
  try {
    info = await stat(sourcePath)
  } catch {
    throw new AppError(`导入的源文件不存在或无法访问：${path.basename(sourcePath)}`)
  }
  if (!info.isFile()) throw new AppError('只能导入文件，不能直接导入文件夹')

  // 先建立 Pending 登记再落盘：落位之后、入库之前进程退出时，重启能识别文件归属（第 9.1 阶段）
  const fileId = randomUUID()
  const fileName = path.basename(sourcePath)
  const storageKey = buildFileStorageKey(fileId, 1, extensionFromFileName(fileName))
  const pending = await beginLibraryPendingTask({
    rootDir,
    operation: 'import',
    fileId,
    versionNumber: 1,
    storageKey,
    folderId: folder.id
  })
  let stored: StoredLibraryFile
  try {
    stored = await storeImportedFile(sourcePath, { rootDir, fileId, versionNumber: 1, fileName })
    await markLibraryPendingPlaced(rootDir, pending.taskId).catch(() => undefined)
    smokeLibraryCrashAt('after-placed')
  } catch (error) {
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  let saved
  try {
    saved = registerImportedFile({
      fileId: stored.fileId,
      folderId: folder.id,
      name: stored.fileName,
      extension: stored.extension,
      mimeType: stored.mimeType,
      fileSize: stored.fileSize,
      checksum: stored.checksum,
      storageKey: stored.storageKey
    })
  } catch (error) {
    // 数据库写入失败：删除本次刚生成的受管副本，不留「有盘无库」半成品，也不动用户原始文件
    await removeStoredFileQuietly(stored.storageKey, rootDir)
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  smokeLibraryCrashAt('after-commit')
  syncLibrarySearchFile(saved.file.id)
  await completeLibraryPendingTask(rootDir, pending.taskId)
  enqueueLibraryParse(saved.file.id)
  const duplicateOf = findDuplicateFilesByChecksum(saved.file.checksum, saved.file.id)
  return {
    fileName: stored.fileName,
    finalName: saved.file.name,
    renamed: saved.file.name !== stored.fileName,
    file: saved.file,
    duplicateOf
  }
}

/** 批量导入（串行逐个报告结果；供测试与其他调用直接使用，UI 端可逐文件展示进度与取消） */
export async function importLibraryFiles(
  folderId: string,
  sourcePaths: string[],
  rootDir: string,
  onProgress?: (index: number, total: number, sourcePath: string) => void
): Promise<Array<{ sourcePath: string; ok: true; result: LibraryImportResult } | { sourcePath: string; ok: false; error: string }>> {
  const results: Array<
    { sourcePath: string; ok: true; result: LibraryImportResult } | { sourcePath: string; ok: false; error: string }
  > = []
  for (let index = 0; index < sourcePaths.length; index += 1) {
    const sourcePath = sourcePaths[index] as string
    onProgress?.(index, sourcePaths.length, sourcePath)
    try {
      const result = await importLibraryFile({ folderId, sourcePath }, rootDir)
      results.push({ sourcePath, ok: true, result })
    } catch (error) {
      results.push({ sourcePath, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return results
}

function copyNameFor(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const base = dot > 0 ? fileName.slice(0, dot) : fileName
  const suffix = dot > 0 ? fileName.slice(dot) : ''
  return `${base} - 副本${suffix}`
}

/**
 * 复制文件：
 * - 生成全新 fileId 与独立受管存储副本（重新校验 SHA-256），不共享 storage_key；
 * - 新文件从 V1 开始，不复制源文件历史版本；
 * - 同目录重名自动追加 (1)…；复制后重新进入异步解析流程。
 */
export async function copyLibraryFile(input: { fileId: string; folderId: string }, rootDir: string): Promise<LibraryFile> {
  return withAuditAsync(
    { operation: 'library.file.copy', objectType: 'library_file', objectId: input.fileId, businessId: input.folderId },
    () => copyLibraryFileCore(input, rootDir),
    (result) => ({ objectId: result.id, businessId: result.folderId, detail: { name: result.name, size: result.fileSize } })
  )
}

async function copyLibraryFileCore(input: { fileId: string; folderId: string }, rootDir: string): Promise<LibraryFile> {
  const source = getLibraryFile(input.fileId)
  getFolder(input.folderId)
  const newFileId = randomUUID()
  const desiredName = copyNameFor(source.name)
  const storageKey = buildFileStorageKey(newFileId, 1, extensionFromFileName(desiredName))
  const pending = await beginLibraryPendingTask({
    rootDir,
    operation: 'copy',
    fileId: newFileId,
    versionNumber: 1,
    storageKey,
    folderId: input.folderId
  })
  let stored
  try {
    stored = await copyStoredFileToNew(source.storageKey, {
      rootDir,
      fileId: newFileId,
      versionNumber: 1,
      fileName: desiredName,
      expectedChecksum: source.checksum,
      expectedSize: source.fileSize
    })
    await markLibraryPendingPlaced(rootDir, pending.taskId).catch(() => undefined)
    smokeLibraryCrashAt('after-placed')
  } catch (error) {
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  let saved
  try {
    saved = registerImportedFile({
      fileId: newFileId,
      folderId: input.folderId,
      name: stored.fileName,
      extension: stored.extension,
      mimeType: source.mimeType ?? stored.mimeType,
      fileSize: stored.fileSize,
      checksum: stored.checksum,
      storageKey: stored.storageKey
    })
  } catch (error) {
    await removeStoredFileQuietly(stored.storageKey, rootDir)
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  smokeLibraryCrashAt('after-commit')
  syncLibrarySearchFile(saved.file.id)
  await completeLibraryPendingTask(rootDir, pending.taskId)
  enqueueLibraryParse(saved.file.id)
  return saved.file
}

/** 把外部源文件作为新版本存入（同一 fileId，版本号递增；旧版本文件保留不动；解析状态重置并重新排队） */
export async function addLibraryFileVersionFromSource(
  fileId: string,
  sourcePath: string,
  rootDir: string
): Promise<LibraryFile> {
  return withAuditAsync(
    { operation: 'library.file.version-upgrade', objectType: 'library_file', objectId: fileId },
    () => addLibraryFileVersionFromSourceCore(fileId, sourcePath, rootDir),
    (result) => ({ objectId: result.id, detail: { name: result.name, size: result.fileSize } })
  )
}

async function addLibraryFileVersionFromSourceCore(
  fileId: string,
  sourcePath: string,
  rootDir: string
): Promise<LibraryFile> {
  const file = getLibraryFile(fileId)
  const source = cleanSourcePath(sourcePath)
  if (isInsideRoot(rootDir, source)) throw new AppError('不能从资料库受管存储目录选择新版本文件')
  let info
  try {
    info = await stat(source)
  } catch {
    throw new AppError(`新版本源文件不存在或无法访问：${path.basename(source)}`)
  }
  if (!info.isFile()) throw new AppError('新版本只能选择文件，不能选择文件夹')
  const sourceExt = extensionFromFileName(source)
  const currentExt = (file.extension ?? 'bin').toLowerCase()
  if (sourceExt !== currentExt) {
    throw new AppError(`新版本文件类型必须与原文件一致（需要 .${currentExt} 文件）`)
  }
  const versions = getLibraryFileVersions(fileId)
  const maxVersion = versions.reduce((max, item) => Math.max(max, item.versionNumber), 0)
  const nextVersion = maxVersion + 1
  const storageKey = buildFileStorageKey(fileId, nextVersion, extensionFromFileName(file.name))
  const pending = await beginLibraryPendingTask({
    rootDir,
    operation: 'version-upgrade',
    fileId,
    versionNumber: nextVersion,
    storageKey,
    folderId: file.folderId
  })
  let stored
  try {
    stored = await storeImportedFile(source, {
      rootDir,
      fileId,
      versionNumber: nextVersion,
      fileName: file.name
    })
    await markLibraryPendingPlaced(rootDir, pending.taskId).catch(() => undefined)
    smokeLibraryCrashAt('after-placed')
  } catch (error) {
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  try {
    addLibraryFileVersion({
      fileId,
      versionNumber: nextVersion,
      checksum: stored.checksum,
      storageKey: stored.storageKey,
      fileSize: stored.fileSize
    })
  } catch (error) {
    // 新版本落库失败：只清理刚生成的未引用版本文件，历史版本和当前文件都不受影响
    await removeStoredFileQuietly(stored.storageKey, rootDir)
    await completeLibraryPendingTask(rootDir, pending.taskId)
    throw error
  }
  smokeLibraryCrashAt('after-commit')
  await completeLibraryPendingTask(rootDir, pending.taskId)
  // 新版本先清空旧正文索引，等新版本解析完成后写入新正文，避免搜到旧版本内容
  syncLibrarySearchFile(fileId, { body: '' })
  enqueueLibraryParse(fileId)
  return getLibraryFile(fileId)
}

// ---------- 文件夹管理（带审计 + 全文索引文件夹路径同步） ----------

export function createFolderService(input: { name: string; parentId?: string | null }): LibraryFolder {
  return withAuditSync(
    {
      operation: 'library.folder.create',
      objectType: 'library_folder',
      detail: { name: input.name, parentId: input.parentId ?? null }
    },
    () => createFolder({ name: input.name, parentId: input.parentId ?? null }),
    (folder) => ({ objectId: folder.id, detail: { name: folder.name, parentId: folder.parentId } })
  )
}

export function renameFolderService(folderId: string, name: string): LibraryFolder {
  return withAuditSync(
    { operation: 'library.folder.rename', objectType: 'library_folder', objectId: folderId, detail: { name } },
    () => {
      const folder = renameFolder(folderId, name)
      refreshLibrarySearchNames()
      return folder
    }
  )
}

export function moveFolderService(folderId: string, parentId: string | null): LibraryFolder {
  return withAuditSync(
    { operation: 'library.folder.move', objectType: 'library_folder', objectId: folderId, detail: { parentId } },
    () => {
      const folder = moveFolder(folderId, parentId)
      refreshLibrarySearchNames()
      return folder
    }
  )
}

export function deleteFolderService(folderId: string, opts: { confirmNonEmpty?: boolean } = {}): DeleteFolderResult {
  return withAuditSync(
    { operation: 'library.folder.soft-delete', objectType: 'library_folder', objectId: folderId },
    () => {
      const result = deleteFolder(folderId, opts)
      refreshLibrarySearchNames()
      return result
    },
    (result) => ({ detail: { deletedFolderIds: result.deletedFolderIds, deletedFileCount: result.deletedFileCount } })
  )
}

export function renameLibraryFileService(fileId: string, name: string): LibraryFile {
  return withAuditSync(
    { operation: 'library.file.rename', objectType: 'library_file', objectId: fileId, detail: { name } },
    () => {
      const file = renameLibraryFile(fileId, name)
      syncLibrarySearchFile(fileId)
      return file
    }
  )
}

export function moveLibraryFileService(fileId: string, folderId: string): LibraryFile {
  return withAuditSync(
    { operation: 'library.file.move', objectType: 'library_file', objectId: fileId, businessId: folderId },
    () => {
      const file = moveLibraryFile(fileId, folderId)
      syncLibrarySearchFile(fileId)
      return file
    }
  )
}

export function deleteLibraryFileService(fileId: string): LibraryFile {
  return withAuditSync(
    { operation: 'library.file.soft-delete', objectType: 'library_file', objectId: fileId },
    () => {
      const file = deleteLibraryFile(fileId)
      removeLibrarySearchFile(fileId)
      return file
    }
  )
}

/** 恢复已软删除的资料记录：按当前实际解析状态恢复全文索引 */
export async function restoreLibraryFileService(fileId: string, rootDir: string): Promise<LibraryFile> {
  return withAuditAsync(
    { operation: 'library.file.restore', objectType: 'library_file', objectId: fileId },
    async () => {
      const file = restoreLibraryFile(fileId)
      const content = getLibraryFileContentState(fileId)
      let body = ''
      if (content.status === 'completed' && content.derivedKey) {
        body = (await readDerivedText(content.derivedKey, rootDir)) ?? ''
      }
      syncLibrarySearchFile(fileId, { body })
      return file
    }
  )
}

/** 从受管存储校验并导出（下载）到用户指定位置；不修改受管存储中的文件 */
export async function downloadLibraryFileTo(fileId: string, targetPath: string, rootDir: string): Promise<string> {
  const file = getLibraryFile(fileId)
  const target = path.resolve(targetPath)
  await exportStoredFileToPath(file.storageKey, target, { fileSize: file.fileSize, checksum: file.checksum }, rootDir)
  return target
}

/** 解析出受管存储内可交给系统默认程序打开的绝对路径（只接受 fileId，不接受外部路径） */
export async function resolveLibraryFileForSystemOpen(fileId: string, rootDir: string): Promise<string> {
  const file = getLibraryFile(fileId)
  const target = resolveStoragePath(file.storageKey, rootDir)
  let info
  try {
    info = await stat(target)
  } catch {
    throw new AppError('资料库受管文件不存在或无法访问')
  }
  if (!info.isFile()) throw new AppError('资料库受管存储位置不是普通文件')
  if (info.size !== file.fileSize) throw new AppError('资料库受管文件大小与记录不一致，无法打开')
  return target
}

async function imagePreviewDataUrl(file: LibraryFile, rootDir: string): Promise<LibraryFilePreview> {
  if (file.fileSize > MAX_IMAGE_PREVIEW_BYTES) {
    return {
      fileId: file.id,
      name: file.name,
      extension: file.extension,
      mimeType: file.mimeType,
      previewType: 'unsupported',
      parseStatus: file.parseStatus,
      content: null,
      truncated: false,
      dataUrl: null,
      message: `图片较大（${(file.fileSize / 1024 / 1024).toFixed(1)} MB），超过在线预览上限 ${MAX_IMAGE_PREVIEW_BYTES / 1024 / 1024} MB，请下载或使用系统程序打开。`
    }
  }
  try {
    await assertStoredFileValid(file.storageKey, { fileSize: file.fileSize, checksum: file.checksum }, rootDir)
    const buffer = await readStoredFileBuffer(file.storageKey, rootDir)
    const mime = file.mimeType && file.mimeType.startsWith('image/') ? file.mimeType : `image/${file.extension ?? 'png'}`
    return {
      fileId: file.id,
      name: file.name,
      extension: file.extension,
      mimeType: mime,
      previewType: 'image',
      parseStatus: file.parseStatus,
      content: null,
      truncated: false,
      dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
      message: null
    }
  } catch (error) {
    return {
      fileId: file.id,
      name: file.name,
      extension: file.extension,
      mimeType: file.mimeType,
      previewType: 'failed',
      parseStatus: file.parseStatus,
      content: null,
      truncated: false,
      dataUrl: null,
      message: error instanceof Error ? error.message : '图片预览失败'
    }
  }
}

/** 读取受管文件预览：图片直接读受管副本；文档读取与当前版本绑定的解析结果，不依赖用户原始路径 */
export async function getLibraryFilePreview(fileId: string, rootDir: string): Promise<LibraryFilePreview> {
  const file = getLibraryFile(fileId)
  const ext = (file.extension ?? '').toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return imagePreviewDataUrl(file, rootDir)

  const content = getLibraryFileContentState(fileId)
  const base = {
    fileId: file.id,
    name: file.name,
    extension: file.extension,
    mimeType: file.mimeType,
    parseStatus: content.status
  }
  if (content.status === 'pending' || content.status === 'processing') {
    return {
      ...base,
      previewType: content.status,
      content: null,
      truncated: false,
      dataUrl: null,
      message: content.status === 'processing' ? '正在解析文档内容，请稍候…' : '文档已排队，等待解析…'
    }
  }
  if (content.status === 'failed') {
    return {
      ...base,
      previewType: 'failed',
      content: null,
      truncated: false,
      dataUrl: null,
      message: content.errorMessage ?? '文档解析失败，可尝试重新解析或使用系统程序打开。'
    }
  }
  if (content.status === 'unsupported') {
    return {
      ...base,
      previewType: 'unsupported',
      content: null,
      truncated: false,
      dataUrl: null,
      message: content.errorMessage ?? unsupportedReasonForExtension(ext)
    }
  }
  // completed
  if (!PREVIEWABLE_TEXT_EXTENSIONS.has(ext)) {
    return {
      ...base,
      previewType: ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp' ? 'image' : 'unsupported',
      content: null,
      truncated: false,
      dataUrl: null,
      message: unsupportedReasonForExtension(ext)
    }
  }
  if (!content.derivedKey) {
    return {
      ...base,
      previewType: 'failed',
      content: null,
      truncated: false,
      dataUrl: null,
      message: '解析结果文件缺失，请重新解析'
    }
  }
  const text = await readDerivedText(content.derivedKey, rootDir)
  if (text === null) {
    return {
      ...base,
      previewType: 'failed',
      content: null,
      truncated: false,
      dataUrl: null,
      message: '解析结果文件丢失或损坏，请重新解析'
    }
  }
  const truncated = text.length > MAX_PREVIEW_CHARS
  return {
    ...base,
    previewType: 'text',
    content: truncated ? text.slice(0, MAX_PREVIEW_CHARS) : text,
    truncated,
    dataUrl: null,
    message: text.length === 0 ? '文件内容为空' : null
  }
}

// ---------- 配置（tower_configurations）关联资料库与统一读取服务 ----------

/** 配置关联文件夹：返回当前关联列表（含路径、有效资料数、已删除目录标记） */
export function listConfigurationLibraryBindings(configurationId: string): ConfigurationBoundFolder[] {
  return listBoundFolders(configurationId)
}

/** 添加配置与文件夹的关联；失败时原关联保持不变 */
export function addConfigurationLibraryBinding(input: {
  configurationId: string
  folderId: string
  includeSubfolders?: boolean
}): ConfigurationBoundFolder[] {
  return withAuditSync(
    {
      operation: 'library.binding.add',
      objectType: 'tower_configuration',
      objectId: input.configurationId,
      businessId: input.folderId,
      detail: { includeSubfolders: input.includeSubfolders === true }
    },
    () => {
      addFolderBinding(input.configurationId, input.folderId, { includeSubfolders: input.includeSubfolders })
      return listBoundFolders(input.configurationId)
    }
  )
}

/** 移除配置与文件夹的关联：只删除关联记录，不删除文件夹和资料 */
export function removeConfigurationLibraryBinding(input: {
  configurationId: string
  folderId: string
}): ConfigurationBoundFolder[] {
  return withAuditSync(
    { operation: 'library.binding.remove', objectType: 'tower_configuration', objectId: input.configurationId, businessId: input.folderId },
    () => {
      removeFolderBinding(input.configurationId, input.folderId)
      return listBoundFolders(input.configurationId)
    }
  )
}

/** 设置某个已关联文件夹是否包含子目录；失败时原关联不变 */
export function updateConfigurationLibraryBinding(input: {
  configurationId: string
  folderId: string
  includeSubfolders: boolean
}): ConfigurationBoundFolder[] {
  return withAuditSync(
    {
      operation: 'library.binding.update',
      objectType: 'tower_configuration',
      objectId: input.configurationId,
      businessId: input.folderId,
      detail: { includeSubfolders: input.includeSubfolders }
    },
    () => {
      updateFolderBindingOptions(input.configurationId, input.folderId, {
        includeSubfolders: input.includeSubfolders
      })
      return listBoundFolders(input.configurationId)
    }
  )
}

/** 批量保存配置关联文件夹（事务替换，失败整批回滚，原关联不变；保留各文件夹子目录选项） */
export function saveConfigurationLibraryBindings(input: {
  configurationId: string
  folderIds: string[]
  includeSubfolders?: boolean
  includeSubfoldersByFolder?: Record<string, boolean>
}): ConfigurationBoundFolder[] {
  return withAuditSync(
    {
      operation: 'library.binding.replace',
      objectType: 'tower_configuration',
      objectId: input.configurationId,
      detail: { folderIds: input.folderIds, includeSubfolders: input.includeSubfolders === true }
    },
    () => {
      replaceFolderBindings(input.configurationId, input.folderIds, {
        maxFolders: 200,
        includeSubfolders: input.includeSubfolders,
        includeSubfoldersByFolder: input.includeSubfoldersByFolder
      })
      return listBoundFolders(input.configurationId)
    }
  )
}

function toConfigurationLibraryFile(record: ConfigurationLibraryFileRecord, rootDir: string): ConfigurationLibraryFile {
  const derivedExists = record.parseStatus === 'completed' && record.derivedKey
    ? existsSync(resolveStoragePath(record.derivedKey, rootDir))
    : false
  return {
    fileId: record.fileId,
    name: record.name,
    extension: record.extension,
    mimeType: record.mimeType,
    fileSize: record.fileSize,
    versionId: record.versionId,
    versionNumber: record.versionNumber,
    checksum: record.checksum,
    folderId: record.folderId,
    folderName: record.folderName,
    folderPath: record.folderPath,
    parseStatus: record.parseStatus,
    parseError: record.parseError,
    contentAvailable: derivedExists
  }
}

type StorageCheckResult =
  | { ok: true }
  | { ok: false; skipped: ConfigurationLibrarySkippedFile }

async function checkConfigurationFileStorage(
  record: ConfigurationLibraryFileRecord,
  rootDir: string
): Promise<StorageCheckResult> {
  try {
    const target = resolveStoragePath(record.storageKey, rootDir)
    const info = await stat(target)
    if (!info.isFile()) {
      return {
        ok: false,
        skipped: {
          fileId: record.fileId,
          name: record.name,
          folderId: record.folderId,
          reason: 'storage_missing',
          message: '受管文件不存在或不是普通文件'
        }
      }
    }
    if (info.size !== record.fileSize) {
      return {
        ok: false,
        skipped: {
          fileId: record.fileId,
          name: record.name,
          folderId: record.folderId,
          reason: 'storage_size_mismatch',
          message: `受管文件大小与当前版本记录不一致（实际 ${info.size}，记录 ${record.fileSize}）`
        }
      }
    }
    return { ok: true }
  } catch {
    return {
      ok: false,
      skipped: {
        fileId: record.fileId,
        name: record.name,
        folderId: record.folderId,
        reason: 'storage_missing',
        message: '受管文件不存在或无法访问'
      }
    }
  }
}

/**
 * 统一读取配置关联资料库上下文：
 * - configurationId 必须是 tower_configurations.id；
 * - 结果只包含当前有效版本、未软删除、目录有效、受管文件存在的资料；
 * - 不返回 storage_key、受管存储绝对路径或派生文本路径；正文读取只能走安全读取接口；
 * - 磁盘缺失或大小不一致的资料进入 skippedFiles，不伪装成有效资料。
 */
export async function getConfigurationLibraryContext(
  configurationId: string,
  rootDir: string
): Promise<ConfigurationLibraryContext> {
  const bindings = listBoundFolders(configurationId)
  const records = listFilesByConfigurationId(configurationId)
  const files: ConfigurationLibraryFile[] = []
  const skippedFiles: ConfigurationLibrarySkippedFile[] = []
  for (const record of records) {
    const storageCheck = await checkConfigurationFileStorage(record, rootDir)
    if (!storageCheck.ok) {
      skippedFiles.push(storageCheck.skipped)
      continue
    }
    files.push(toConfigurationLibraryFile(record, rootDir))
  }
  return { configurationId, bindings, files, skippedFiles }
}

/** 第 5 阶段统一资料读取服务入口（供第 6 阶段业务逻辑直接调用；本阶段不修改选型/方案/订单） */
export async function getLibraryFilesByConfigurationId(
  configurationId: string,
  rootDir: string
): Promise<ConfigurationLibraryFile[]> {
  const context = await getConfigurationLibraryContext(configurationId, rootDir)
  return context.files
}

/**
 * 安全读取配置关联资料的解析文本：
 * - 校验配置真实存在，且该文件确实位于当前配置关联的有效目录树中；
 * - 只使用主进程内部 fileId → 当前版本 storage_key / derived_key，不接受外部路径；
 * - 解析未完成、失败、不支持格式时返回明确状态与说明，不把失败伪装成成功；
 * - 文件软删除、受管文件缺失或跨配置读取均拒绝。
 */
export async function readConfigurationLibraryFileText(
  configurationId: string,
  fileId: string,
  rootDir: string
): Promise<ConfigurationLibraryTextResult> {
  const configId = (configurationId ?? '').trim()
  const targetFileId = (fileId ?? '').trim()
  if (!configId) throw new AppError('配置 ID 不能为空')
  if (!targetFileId) throw new AppError('文件 ID 不能为空')
  const records = listFilesByConfigurationId(configId)
  const record = records.find((item) => item.fileId === targetFileId)
  if (!record) throw new AppError('该资料不在当前配置关联的有效资料范围内，或已被删除')
  const storageCheck = await checkConfigurationFileStorage(record, rootDir)
  if (!storageCheck.ok) {
    throw new AppError(`无法读取资料「${record.name}」：${storageCheck.skipped.message}`)
  }
  const base = {
    configurationId: configId,
    fileId: record.fileId,
    name: record.name,
    versionNumber: record.versionNumber,
    checksum: record.checksum
  }
  if (record.parseStatus === 'pending' || record.parseStatus === 'processing') {
    return {
      ...base,
      status: record.parseStatus,
      text: null,
      message: record.parseStatus === 'processing' ? '文档正在解析中，请稍候' : '文档已排队，等待解析'
    }
  }
  if (record.parseStatus === 'failed' || record.parseStatus === 'unsupported') {
    return {
      ...base,
      status: record.parseStatus,
      text: null,
      message:
        record.parseError ??
        (record.parseStatus === 'unsupported' ? '该格式暂不支持文本解析' : '文档解析失败，请重新解析')
    }
  }
  if (!record.derivedKey) {
    return {
      ...base,
      status: 'failed',
      text: null,
      message: '解析结果引用缺失，请重新解析'
    }
  }
  const text = await readDerivedText(record.derivedKey, rootDir)
  if (text === null) {
    return {
      ...base,
      status: 'failed',
      text: null,
      message: '解析结果文件缺失或损坏，请重新解析'
    }
  }
  return { ...base, status: 'completed', text, message: null }
}