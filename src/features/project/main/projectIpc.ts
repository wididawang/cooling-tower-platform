import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { PROJECT_CODE_MAX_LENGTH, PROJECT_CODE_PATTERN } from '@shared/constants'
import type { Project, ProjectRestoreResult } from '@shared/types'
import {
  createProject,
  getProject,
  listDeletedProjects,
  listProjects,
  removeProject,
  restoreProject,
  updateProject
} from '@features/project/main/projectService'
import { handle } from '@main/ipc/registerIpc'

const statusSchema = z.enum(['设计中', '切割中', '组装中', '已交付', '已暂停'])

const codeSchema = z
  .string()
  .trim()
  .min(1, '项目编号不能为空')
  .max(PROJECT_CODE_MAX_LENGTH, `项目编号不能超过 ${PROJECT_CODE_MAX_LENGTH} 个字符`)
  .regex(PROJECT_CODE_PATTERN, '项目编号只能包含中文、字母、数字和短横线')

const towerGroupSchema = z.object({
  kind: z.enum(['closed', 'open', 'other']),
  label: z.string().trim().max(40).default(''),
  models: z.array(z.string().trim().max(40)).max(6)
})

const listSchema = z
  .object({
    keyword: z.string().trim().max(60).optional(),
    status: statusSchema.optional()
  })
  .optional()

const createSchema = z.object({
  code: codeSchema,
  name: z.string().trim().min(1, '项目名称不能为空').max(80, '项目名称不能超过 80 个字符'),
  customer: z.string().trim().max(60).optional(),
  contractNo: z.string().trim().max(60).optional(),
  towerType: z.string().trim().max(120).optional(),
  towerGroups: z.array(towerGroupSchema).max(6).nullable().optional(),
  status: statusSchema.optional(),
  remark: z.string().trim().max(500).optional()
})

const updateSchema = z.object({
  id: z.string().min(1),
  patch: z.object({
    code: codeSchema.optional(),
    name: z.string().trim().min(1, '项目名称不能为空').max(80).optional(),
    customer: z.string().trim().max(60).nullable().optional(),
    contractNo: z.string().trim().max(60).nullable().optional(),
    towerType: z.string().trim().max(120).nullable().optional(),
    towerGroups: z.array(towerGroupSchema).max(6).nullable().optional(),
    status: statusSchema.optional(),
    remark: z.string().trim().max(500).nullable().optional()
  })
})

export function registerProjectIpc(): void {
  handle(CHANNELS.project.list, listSchema, (query): Project[] => listProjects(query ?? {}))

  handle(CHANNELS.project.get, z.string().min(1, '项目 ID 不能为空'), (id): Project => getProject(id))

  handle(CHANNELS.project.create, createSchema, (input): Promise<Project> => createProject(input))

  handle(CHANNELS.project.update, updateSchema, (input): Promise<Project> => updateProject(input))

  handle(CHANNELS.project.remove, z.string().min(1, '项目 ID 不能为空'), (id): void => {
    removeProject(id)
  })

  handle(CHANNELS.project.listDeleted, z.undefined(), (): Project[] => listDeletedProjects())

  handle(CHANNELS.project.restore, z.string().min(1, '项目 ID 不能为空'), (id): ProjectRestoreResult =>
    restoreProject(id)
  )
}
