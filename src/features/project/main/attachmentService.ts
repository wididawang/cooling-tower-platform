import { createHash, randomUUID } from 'crypto'
import { createReadStream, existsSync } from 'fs'
import { copyFile, mkdir, rename, rm, stat } from 'fs/promises'
import path from 'path'
import { BrowserWindow, dialog, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import {
  ARCHIVE_DIR,
  ATTACHMENT_CATEGORY_DIRS,
  ATTACHMENT_CATEGORY_LABELS
} from '@shared/constants'
import type { Attachment, AttachmentCategory, Project } from '@shared/types'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import * as attachmentRepo from '@features/project/main/attachmentRepo'
import type { AttachmentRecord } from '@features/project/main/attachmentRepo'
import * as projectRepo from '@features/project/main/projectRepo'
import { isInside } from '@main/utils/dir'

function resolveProject(projectId: string): Project {
  const project = projectRepo.findById(projectId)
  if (!project) throw new AppError('项目不存在或已删除')
  if (!project.rootDir) throw new AppError('该项目还没有资料目录，请先在项目台账里重新保存一次')
  return project
}

function requireProjectRoot(project: Project): string {
  if (!project.rootDir) throw new AppError('该项目还没有资料目录')
  return path.resolve(project.rootDir)
}

/** 库里统一存正斜杠，避免不同来源的分隔符混在一起 */
function toRelPath(projectDir: string, absPath: string): string {
  return path.relative(projectDir, absPath).split(path.sep).join('/')
}

function toAbsPath(projectDir: string, relPath: string): string {
  return path.resolve(projectDir, relPath)
}

function toAttachment(record: AttachmentRecord, projectDir: string): Attachment {
  return {
    id: record.id,
    projectId: record.projectId,
    category: record.category,
    fileName: record.fileName,
    relPath: record.relPath,
    absPath: toAbsPath(projectDir, record.relPath),
    ext: record.ext,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    rev: record.rev,
    createdAt: record.createdAt,
    archivedAt: record.archivedAt
  }
}

/** 分块算 sha256，避免大图纸一次性读进内存 */
async function hashFile(absPath: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(absPath)
  for await (const chunk of stream) {
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

/** Windows 文件名里不能出现的字符，统一替换成短横线；控制字符也要清，否则复制到别的盘会失败 */
// eslint-disable-next-line no-control-regex -- 就是要匹配 \u0000-\u001f 这批控制字符
const UNSAFE_NAME_CHARS = /[<>:"|?*\u0000-\u001f]/g

/** 同名不动手：a.pdf 已存在就变成 a(2).pdf、a(3).pdf…… */
function withSequence(baseName: string, ext: string, index: number): string {
  return index <= 1 ? `${baseName}${ext}` : `${baseName}(${index})${ext}`
}

async function pickFreeName(dirAbs: string, fileName: string, projectId: string, projectDir: string): Promise<string> {
  const ext = path.extname(fileName)
  const baseName = path.basename(fileName, ext).replace(UNSAFE_NAME_CHARS, '-').slice(0, 120).trim() || '附件'
  for (let index = 1; index <= 999; index += 1) {
    const candidate = withSequence(baseName, ext, index)
    const candidateAbs = path.join(dirAbs, candidate)
    // 库里没登记、磁盘上却已经有同名文件（手工拷进来的、从旧备份恢复的）也不能覆盖，直接跳到下一个名字
    if (existsSync(candidateAbs)) continue
    const candidateRel = toRelPath(projectDir, candidateAbs)
    if (!attachmentRepo.existsByRelPath(projectId, candidateRel)) return candidate
  }
  throw new AppError(`同名文件过多，请先整理目录：${fileName}`)
}

async function ensureCategoryDir(projectDir: string, category: AttachmentCategory): Promise<string> {
  const subDir = ATTACHMENT_CATEGORY_DIRS[category]
  const dirAbs = path.join(projectDir, subDir)
  if (!isInside(projectDir, dirAbs)) throw new AppError('目标目录超出项目目录，已阻止')
  try {
    await mkdir(dirAbs, { recursive: true })
  } catch {
    throw new AppError(`无法在项目目录下创建「${subDir}」，请检查磁盘或权限`)
  }
  return dirAbs
}

/** 真正落盘的一步：复制文件 + 算大小/校验值 + 写库 */
async function importOneFile(
  projectId: string,
  projectDir: string,
  category: AttachmentCategory,
  sourcePath: string
): Promise<Attachment> {
  const absSource = path.resolve(sourcePath)
  const sourceStat = await stat(absSource).catch(() => {
    throw new AppError(`源文件不存在或无法读取：${path.basename(sourcePath)}`)
  })
  if (!sourceStat.isFile()) throw new AppError(`只能添加文件：${path.basename(sourcePath)}`)

  const fileName = path.basename(absSource)
  const dirAbs = await ensureCategoryDir(projectDir, category)
  const freeName = await pickFreeName(dirAbs, fileName, projectId, projectDir)

  const targetAbs = path.join(dirAbs, freeName)
  if (!isInside(projectDir, targetAbs)) throw new AppError('目标路径超出项目目录，已阻止')

  try {
    await copyFile(absSource, targetAbs)
  } catch {
    throw new AppError(`复制文件失败：${freeName}（目标磁盘可能已满或无权限）`)
  }

  const targetStat = await stat(targetAbs).catch(async () => {
    await rm(targetAbs, { force: true })
    throw new AppError('复制后的文件读不出来，可能磁盘异常，请重试')
  })
  const sha256 = await hashFile(targetAbs).catch(async () => {
    await rm(targetAbs, { force: true })
    throw new AppError('计算文件校验值失败，可能磁盘异常，请重试')
  })
  const record: AttachmentRecord = {
    id: randomUUID(),
    projectId,
    category,
    fileName: freeName,
    relPath: toRelPath(projectDir, targetAbs),
    ext: path.extname(freeName).replace('.', '').toLowerCase() || null,
    sizeBytes: targetStat.size,
    sha256,
    rev: null,
    createdAt: new Date().toISOString(),
    archivedAt: null,
    archivedPath: null
  }
  try {
    attachmentRepo.insertAttachment(record)
  } catch (error) {
    // 写库失败就把刚复制进去的文件删掉，别留孤儿文件
    await rm(targetAbs, { force: true })
    logger.error(`保存附件记录失败 ${freeName}`, error)
    throw new AppError('保存附件记录失败，具体原因见日志')
  }
  logger.info(`附件入库 ${category} / ${freeName}（${targetStat.size} 字节）`)
  return toAttachment(record, projectDir)
}

export async function listAttachments(projectId: string, category?: AttachmentCategory): Promise<Attachment[]> {
  const project = resolveProject(projectId)
  const projectDir = requireProjectRoot(project)
  return attachmentRepo.listByProject(projectId, category).map((record) => toAttachment(record, projectDir))
}

/** 供界面「添加文件」调用：弹系统文件选择器，可多选 */
export async function addAttachments(projectId: string, category: AttachmentCategory): Promise<Attachment[]> {
  const project = resolveProject(projectId)
  const options: OpenDialogOptions = {
    title: `选择要添加的${ATTACHMENT_CATEGORY_LABELS[category]}文件`,
    properties: ['openFile', 'multiSelections']
  }
  const parent = BrowserWindow.getFocusedWindow()
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return []
  return addFilesFromPaths(project.id, category, picked.filePaths)
}

/** 不弹窗的入口：指定路径直接入库，方便批量导入、自动化验证和生产证据归档 */
export async function addFilesFromPaths(
  projectId: string,
  category: AttachmentCategory,
  sourcePaths: string[]
): Promise<Attachment[]> {
  const project = resolveProject(projectId)
  const projectDir = requireProjectRoot(project)
  const added: Attachment[] = []
  const failures: string[] = []
  for (const sourcePath of sourcePaths) {
    try {
      added.push(await importOneFile(project.id, projectDir, category, sourcePath))
    } catch (error) {
      failures.push(`${path.basename(sourcePath)}：${error instanceof Error ? error.message : '未知错误'}`)
    }
  }
  if (failures.length > 0) {
    throw new AppError(
      `有 ${failures.length} 个文件没添加成功（已添加 ${added.length} 个）：${failures.slice(0, 3).join('；')}`
    )
  }
  return added
}

/** 归档：移到 99_归档 并按时间戳改名，数据库只记软删，不真删文件 */
export async function archiveAttachment(id: string): Promise<Attachment> {
  const record = attachmentRepo.findById(id)
  if (!record) throw new AppError('附件记录不存在')
  if (record.archivedAt) throw new AppError('该附件已经归档过了')

  const project = resolveProject(record.projectId)
  const projectDir = requireProjectRoot(project)
  const sourceAbs = toAbsPath(projectDir, record.relPath)
  const archiveDir = path.join(projectDir, ARCHIVE_DIR)
  await mkdir(archiveDir, { recursive: true })

  const stamp = new Date()
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  const stampText = `${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(
    stamp.getMinutes()
  )}${pad(stamp.getSeconds())}`
  const ext = path.extname(record.fileName)
  const baseName = path.basename(record.fileName, ext)
  // 同一秒里归档两个同名文件会撞名，rename 在新名字上会直接覆盖已有归档，所以撞名就加序号
  let archivedName = `${baseName}_${stampText}${ext}`
  let index = 2
  while (existsSync(path.join(archiveDir, archivedName))) {
    archivedName = `${baseName}_${stampText}(${index})${ext}`
    index += 1
    if (index > 999) throw new AppError('归档目录里同名文件太多，请先整理 99_归档')
  }
  const archivedAbs = path.join(archiveDir, archivedName)
  if (!isInside(projectDir, archivedAbs)) throw new AppError('归档路径超出项目目录，已阻止')

  try {
    await rename(sourceAbs, archivedAbs)
  } catch {
    // 跨盘或占用时退化成复制 + 删除
    try {
      await copyFile(sourceAbs, archivedAbs)
      await rm(sourceAbs, { force: true })
    } catch {
      throw new AppError('归档失败：文件可能正被其它程序占用')
    }
  }

  const archivedAt = new Date().toISOString()
  const archivedRel = toRelPath(projectDir, archivedAbs)
  try {
    attachmentRepo.markArchived(record.id, archivedRel, archivedAt)
  } catch (error) {
    // 数据库没写成，文件不能留在归档目录：尽量改名回原路径，避免记录仍指向旧位置、文件却已经不在
    try {
      await rename(archivedAbs, sourceAbs)
    } catch {
      try {
        await copyFile(archivedAbs, sourceAbs)
        await rm(archivedAbs, { force: true })
      } catch (rollbackError) {
        logger.error(`附件归档写库失败，且文件回滚失败：${archivedAbs}`, rollbackError)
        throw new AppError(`归档记录保存失败，文件也没能自动退回：${archivedAbs}；请手工把它移回 ${sourceAbs}`)
      }
    }
    logger.error(`附件归档写库失败，文件已退回原位：${record.fileName}`, error)
    throw new AppError('归档记录保存失败，文件已退回原位，请重试')
  }
  logger.info(`附件归档 ${record.fileName} -> ${archivedRel}`)

  const updated = attachmentRepo.findById(record.id)
  if (!updated) throw new AppError('附件记录不存在')
  return toAttachment(updated, projectDir)
}

export async function revealAttachment(id: string): Promise<void> {
  const record = attachmentRepo.findById(id)
  if (!record) throw new AppError('附件记录不存在')
  const project = resolveProject(record.projectId)
  const projectDir = requireProjectRoot(project)
  const target = record.archivedAt && record.archivedPath ? toAbsPath(projectDir, record.archivedPath) : toAbsPath(projectDir, record.relPath)
  if (!isInside(projectDir, target)) throw new AppError('路径超出项目目录，已阻止')
  const exists = await stat(target).then(() => true).catch(() => false)
  if (!exists) throw new AppError('文件已被移动或删除，可在 99_归档 里找找')
  shell.showItemInFolder(target)
}

export async function setAttachmentRev(id: string, rev: string | null): Promise<Attachment> {
  const record = attachmentRepo.findById(id)
  if (!record) throw new AppError('附件记录不存在')
  const trimmed = rev?.trim() ?? ''
  attachmentRepo.updateRev(id, trimmed.length > 0 ? trimmed : null)
  const updated = attachmentRepo.findById(id)
  if (!updated) throw new AppError('附件记录不存在')
  const project = resolveProject(record.projectId)
  return toAttachment(updated, requireProjectRoot(project))
}
