import { randomUUID } from 'crypto'
import { mkdir, rm, writeFile } from 'fs/promises'
import path from 'path'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import { getLibraryStorageDir, getTempDir } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { listFolderSummaries } from '@features/library/main/libraryRepo'
import {
  createFolderService,
  deleteLibraryFileService,
  importLibraryFile
} from '@features/library/main/libraryService'
import type {
  ConfigDetail,
  ConfigSummary,
  EngineeringModel,
  FileSetDetail,
  MaterialImportPreview,
  ConfigMaterialImportResult
} from '@features/engineering/types'
import {
  addMaterial,
  confirmBlankQty,
  createConfig,
  createModel,
  duplicateConfig,
  getConfigDetail,
  importMaterials,
  listConfigs,
  listModels,
  removeConfig,
  removeMaterial,
  removeModel,
  removeSpec,
  reorderMaterials,
  saveSpec,
  updateConfig,
  updateMaterial
} from '@features/engineering/main/engineeringRepo'
import { parseMaterialImportFromLibrary } from '@features/engineering/main/materialImport'
import { getFileSetDetail } from '@features/engineering/main/fileSetRepo'

const idSchema = z.string().trim().min(1, '缺少 ID').max(80)
const required = (max: number, message: string): z.ZodString => z.string().trim().min(1, message).max(max)
const optionalText = (max: number): z.ZodOptional<z.ZodNullable<z.ZodString>> => z.string().trim().max(max).nullable().optional()
const qtySchema = z.number().min(0, '单台用量要填 0 以上的数字').max(1000000, '单台用量超出上限').nullable()

/** V4.0 工程资料库：塔型档案、塔型配置、规格参数、单台用料（按配置）、配置版本 */
export function registerEngineeringIpc(): void {
  handle(CHANNELS.engineering.models, z.undefined(), (): EngineeringModel[] => listModels())
  handle(
    CHANNELS.engineering.createModel,
    z.object({ modelCode: required(60, '塔型型号不能为空'), note: optionalText(200) }),
    (input): EngineeringModel => createModel({ modelCode: input.modelCode, note: input.note ?? undefined })
  )
  handle(CHANNELS.engineering.removeModel, idSchema, (modelId): void => removeModel(modelId))
  handle(
    CHANNELS.engineering.configs,
    z.object({ modelId: z.string().max(80).optional() }).optional(),
    (input): ConfigSummary[] => listConfigs(input?.modelId)
  )
  handle(CHANNELS.engineering.configDetail, idSchema, (configId): ConfigDetail => getConfigDetail(configId))
  handle(
    CHANNELS.engineering.createConfig,
    z.object({
      towerModelId: idSchema,
      configurationCode: required(40, '配置代码不能为空'),
      configurationName: required(80, '配置名称不能为空'),
      productCategory: optionalText(20),
      description: optionalText(300)
    }),
    (input): ConfigDetail =>
      createConfig({
        towerModelId: input.towerModelId,
        configurationCode: input.configurationCode,
        configurationName: input.configurationName,
        productCategory: input.productCategory ?? undefined,
        description: input.description ?? undefined
      })
  )
  handle(
    CHANNELS.engineering.duplicateConfig,
    z.object({
      sourceId: idSchema,
      configurationCode: required(40, '配置代码不能为空'),
      configurationName: required(80, '配置名称不能为空')
    }),
    (input): ConfigDetail => duplicateConfig(input)
  )
  handle(
    CHANNELS.engineering.updateConfig,
    z.object({
      id: idSchema,
      configurationName: required(80, '配置名称不能为空'),
      productCategory: optionalText(20),
      description: optionalText(300),
      status: z.enum(['active', 'disabled']).optional()
    }),
    (input): ConfigDetail =>
      updateConfig({
        id: input.id,
        configurationName: input.configurationName,
        productCategory: input.productCategory ?? undefined,
        description: input.description ?? undefined,
        status: input.status
      })
  )
  handle(CHANNELS.engineering.removeConfig, idSchema, (configId): void => removeConfig(configId))
  handle(
    CHANNELS.engineering.saveSpec,
    z.object({
      id: idSchema.optional(),
      configurationId: idSchema,
      attributeKey: required(60, '参数标识不能为空'),
      attributeName: required(60, '参数名称不能为空'),
      attributeValue: required(200, '参数值不能为空'),
      unit: optionalText(20)
    }),
    (input): ConfigDetail => saveSpec({ ...input, unit: input.unit ?? undefined })
  )
  handle(
    CHANNELS.engineering.removeSpec,
    z.object({ id: idSchema, configurationId: idSchema }),
    (input): ConfigDetail => removeSpec(input)
  )
  handle(
    CHANNELS.engineering.addMaterial,
    z.object({
      configurationId: idSchema,
      category: required(30, '分类不能为空'),
      name: optionalText(120),
      spec: required(120, '规格不能为空'),
      unit: required(10, '单位不能为空'),
      qtyPerTower: qtySchema,
      qtyBlankConfirmed: z.boolean().optional(),
      note: optionalText(200)
    }),
    (input): ConfigDetail => addMaterial({ ...input, name: input.name ?? undefined, note: input.note ?? undefined })
  )
  handle(
    CHANNELS.engineering.updateMaterial,
    z.object({
      id: idSchema,
      configurationId: idSchema,
      category: required(30, '分类不能为空'),
      name: optionalText(120),
      spec: required(120, '规格不能为空'),
      unit: required(10, '单位不能为空'),
      qtyPerTower: qtySchema,
      qtyBlankConfirmed: z.boolean().optional(),
      note: optionalText(200)
    }),
    (input): ConfigDetail =>
      updateMaterial({
        id: input.id,
        configurationId: input.configurationId,
        category: input.category,
        name: input.name ?? undefined,
        spec: input.spec,
        unit: input.unit,
        qtyPerTower: input.qtyPerTower,
        qtyBlankConfirmed: input.qtyBlankConfirmed,
        note: input.note ?? undefined
      })
  )
  handle(
    CHANNELS.engineering.removeMaterial,
    z.object({ id: idSchema, configurationId: idSchema }),
    (input): ConfigDetail => removeMaterial(input)
  )
  /** 拖入的采购清单：先把文件字节归档进内置资料库，再从受管副本解析；不直接读取用户本机路径 */
  handle(
    CHANNELS.engineering.parseMaterialImport,
    z.object({
      fileName: z.string().trim().min(1, '缺少文件名').max(255, '文件名过长'),
      bytes: z.instanceof(Uint8Array)
    }),
    async (input): Promise<MaterialImportPreview> => {
      const fileName = path.basename(input.fileName)
      const ext = path.extname(fileName).toLowerCase()
      if (ext !== '.xlsx' && ext !== '.xlsm') {
        throw new AppError(`「${fileName}」不是 xlsx 文件，请拖 .xlsx 格式的采购清单`)
      }
      const folderName = '采购清单导入'
      const existing = listFolderSummaries().find((folder) => folder.parentId === null && folder.name === folderName)
      const folder = existing ?? createFolderService({ name: folderName, parentId: null })
      const tempDir = getTempDir()
      await mkdir(tempDir, { recursive: true })
      const tempFile = path.join(tempDir, `material-import-${randomUUID()}${ext}`)
      await writeFile(tempFile, Buffer.from(input.bytes))
      let libraryFileId = ''
      try {
        const imported = await importLibraryFile({ folderId: folder.id, sourcePath: tempFile }, getLibraryStorageDir())
        libraryFileId = imported.file.id
      } finally {
        await rm(tempFile, { force: true }).catch(() => undefined)
      }
      try {
        return await parseMaterialImportFromLibrary(libraryFileId, getLibraryStorageDir())
      } catch (error) {
        try {
          deleteLibraryFileService(libraryFileId)
        } catch {
          /* 清理失败不影响错误返回 */
        }
        throw error
      }
    }
  )
  handle(
    CHANNELS.engineering.importMaterials,
    z.object({
      configurationId: idSchema,
      mode: z.enum(['append', 'replace']),
      sourceName: z.string().trim().max(80).optional(),
      rows: z
        .array(
          z.object({
            category: required(30, '分类不能为空'),
            spec: required(120, '规格不能为空'),
            unit: required(10, '单位不能为空'),
            qtyPerTower: qtySchema,
            qtyBlankConfirmed: z.boolean().optional(),
            note: optionalText(200)
          })
        )
        .min(1, '没有可导入的物料行')
        .max(500, '一次最多导入 500 行')
    }),
    (input): ConfigMaterialImportResult =>
      importMaterials({
        configurationId: input.configurationId,
        mode: input.mode,
        sourceName: input.sourceName,
        rows: input.rows.map((row) => ({
          category: row.category,
          spec: row.spec,
          unit: row.unit,
          qtyPerTower: row.qtyPerTower,
          qtyBlankConfirmed: row.qtyBlankConfirmed,
          note: row.note ?? null
        }))
      })
  )
  handle(
    CHANNELS.engineering.confirmBlankQty,
    z.object({ configurationId: idSchema }),
    (input): ConfigDetail => confirmBlankQty(input)
  )
  handle(
    CHANNELS.engineering.reorderMaterials,
    z.object({
      configurationId: idSchema,
      orderedIds: z.array(idSchema).max(500, '用料行太多了')
    }),
    (input): ConfigDetail => reorderMaterials(input)
  )

  // ---------- 历史工程文件绑定：仅数据库归档展示，不扫描、不打开任何外部路径 ----------
  handle(CHANNELS.engineering.fileSet, idSchema, (configId): FileSetDetail => getFileSetDetail(configId))
}