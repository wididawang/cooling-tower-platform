import { randomUUID } from 'crypto'
import path from 'path'
import type {
  Project,
  ProjectInput,
  ProjectListQuery,
  ProjectPatch,
  ProjectRestoreResult,
  ProjectUpdateInput
} from '@shared/types'
import * as projectRepo from '@features/project/main/projectRepo'
import { logger } from '@main/utils/logger'
import { AppError } from '@main/utils/result'
import { ensureProjectDirs, projectDirPath, renameProjectDir } from '@main/utils/dir'
import { getWritableRootDir } from '@features/settings/main/settingsService'
import { sanitizeTowerGroups } from '@shared/towerGroups'

function normalizeText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function listProjects(query: ProjectListQuery): Project[] {
  return projectRepo.listProjects(query)
}

export function getProject(id: string): Project {
  const project = projectRepo.findById(id)
  if (!project) throw new AppError('项目不存在或已删除')
  return project
}

export async function createProject(input: ProjectInput): Promise<Project> {
  const code = input.code.trim()
  const name = input.name.trim()
  if (projectRepo.existsByCode(code)) {
    throw new AppError('编号已存在')
  }
  // 先落目录再写库：目录建不出来（盘符不存在/无权限）就不用往库里塞脏记录
  const projectDir = await ensureProjectDirs(await getWritableRootDir(), code)
  const now = new Date().toISOString()
  const project: Project = {
    id: randomUUID(),
    code,
    name,
    customer: normalizeText(input.customer),
    contractNo: normalizeText(input.contractNo),
    towerType: normalizeText(input.towerType),
    towerGroups: sanitizeTowerGroups(input.towerGroups),
    status: input.status ?? '设计中',
    rootDir: projectDir,
    remark: normalizeText(input.remark),
    deletedAt: null,
    createdAt: now,
    updatedAt: now
  }
  try {
    projectRepo.insertProject(project)
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE')) {
      throw new AppError('编号已存在')
    }
    logger.error(`保存项目失败 ${project.code}`, error)
    throw new AppError('保存项目失败，具体原因见日志')
  }
  logger.info(`新建项目 ${project.code}（${project.name}）`)
  return project
}

export async function updateProject(input: ProjectUpdateInput): Promise<Project> {
  const current = projectRepo.findById(input.id)
  if (!current) throw new AppError('项目不存在或已删除')

  const patch: ProjectPatch = {}
  if (input.patch.name !== undefined) {
    const name = input.patch.name.trim()
    if (!name) throw new AppError('项目名称不能为空')
    patch.name = name
  }
  if (input.patch.customer !== undefined) patch.customer = normalizeText(input.patch.customer)
  if (input.patch.contractNo !== undefined) patch.contractNo = normalizeText(input.patch.contractNo)
  if (input.patch.towerType !== undefined) patch.towerType = normalizeText(input.patch.towerType)
  if (input.patch.towerGroups !== undefined) patch.towerGroups = sanitizeTowerGroups(input.patch.towerGroups)
  if (input.patch.remark !== undefined) patch.remark = normalizeText(input.patch.remark)
  if (input.patch.status !== undefined) patch.status = input.patch.status

  // 编号改动要连目录一起改：先校验唯一性，再把旧目录改名，最后和普通字段一起写库
  let oldRootDir: string | null = null
  let nextRootDir: string | undefined
  if (input.patch.code !== undefined) {
    const code = input.patch.code.trim()
    if (!code) throw new AppError('项目编号不能为空')
    if (code !== current.code) {
      if (projectRepo.existsByCodeExcept(code, current.id)) throw new AppError('编号已存在')
      patch.code = code
      if (current.rootDir) {
        oldRootDir = current.rootDir
        nextRootDir = projectDirPath(path.dirname(current.rootDir), code)
        await renameProjectDir(current.rootDir, nextRootDir)
      } else {
        // 老数据没有目录记录时，按当前资料根目录补建一套规范目录
        nextRootDir = await ensureProjectDirs(await getWritableRootDir(), code)
      }
    }
  }

  const now = new Date().toISOString()
  try {
    projectRepo.applyPatch(current.id, patch, now, nextRootDir)
  } catch (error) {
    // 目录已经改了但库没写进去，尽量把目录改回去，别留下 code 和目录不一致的项目
    if (oldRootDir && nextRootDir) {
      try {
        await renameProjectDir(nextRootDir, oldRootDir)
      } catch (rollbackError) {
        logger.error(`项目目录回滚失败 ${nextRootDir} → ${oldRootDir}`, rollbackError)
      }
    }
    // 极端情况下唯一索引仍可能撞（比如两个窗口同时保存），给用户一句能看懂的话
    if (error instanceof Error && error.message.includes('UNIQUE')) throw new AppError('编号已存在')
    throw error
  }
  const updated = projectRepo.findById(current.id)
  if (!updated) throw new AppError('项目不存在或已删除')
  logger.info(patch.code ? `更新项目 ${current.code} → ${updated.code}（目录已同步改名）` : `更新项目 ${updated.code}`)
  return updated
}

/** 只做软删除，不动磁盘上任何文件 */
export function removeProject(id: string): void {
  const current = projectRepo.findById(id)
  if (!current) throw new AppError('项目不存在或已删除')
  projectRepo.softDelete(current.id, new Date().toISOString())
  logger.info(`软删除项目 ${current.code}`)
}

export function listDeletedProjects(): Project[] {
  return projectRepo.listDeletedProjects()
}

export function restoreProject(id: string): ProjectRestoreResult {
  const result = projectRepo.restoreProject(id, new Date().toISOString())
  if (!result) throw new AppError('项目不存在或已经被恢复')
  logger.info(`恢复项目 ${result.project.code}${result.codeChanged ? '（原编号被占用，已改名）' : ''}`)
  return result
}
