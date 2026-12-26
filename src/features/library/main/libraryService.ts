import { randomUUID } from 'crypto'
import { stat } from 'fs/promises'
import path from 'path'
import { AppError } from '@main/utils/result'
import { buildFileStorageKey, extensionFromFileName, resolveStoragePath } from './libraryPaths'
import {
  getFolder,
  getLibraryFile,
  getLibraryFileContentState,
  getLibraryFileVersion,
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
  addLibraryFileVersion
} from './libraryRepo'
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

/**
 * 按冻结版本号从受管存储导出指定历史版本（订单文件夹图纸复制用）：
 * 只认 library_file_versions 里该版本的 storage_key/checksum/size 并校验后复制；
 * 冻结版本不存在直接抛错，绝不静默改用资料库当前版本。
 */
export async function downloadLibraryFileVersionTo(
  fileId: string,
  versionNumber: number,
  targetPath: string,
  rootDir: string
): Promise<string> {
  const version = getLibraryFileVersion(fileId, versionNumber)
  if (!version) {
    throw new AppError(`资料库冻结版本不存在：fileId=${fileId} V${versionNumber}，未用资料库当前版本替代`)
  }
  const target = path.resolve(targetPath)
  await exportStoredFileToPath(
    version.storageKey,
    target,
    { fileSize: version.fileSize, checksum: version.checksum },
    rootDir
  )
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
