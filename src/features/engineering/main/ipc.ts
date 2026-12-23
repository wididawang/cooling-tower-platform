import { BrowserWindow, dialog, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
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
import { parseMaterialImport } from '@features/engineering/main/materialImport'
import {
  assertExistingPath,
  getFileSetDetail,
  saveFileBinding,
  scanFileSet
} from '@features/engineering/main/fileSetRepo'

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
  handle(
    CHANNELS.engineering.parseMaterialImport,
    z.object({ file: z.string().trim().min(1, '缺少文件路径').max(500) }),
    (input): Promise<MaterialImportPreview> => parseMaterialImport(input.file)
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

  // ---------- P3 工程文件索引 ----------
  const bindPath = z.string().trim().max(500).nullable().optional()

  handle(CHANNELS.engineering.fileSet, idSchema, (configId): FileSetDetail => getFileSetDetail(configId))

  handle(
    CHANNELS.engineering.saveFileBinding,
    z.object({
      configurationId: idSchema,
      sourceRoot: bindPath,
      cadDirectory: bindPath,
      cadMainFile: bindPath,
      inventorDirectory: bindPath,
      inventorAssemblyFile: bindPath
    }),
    (input): FileSetDetail => saveFileBinding(input)
  )

  handle(
    CHANNELS.engineering.scanFileSet,
    z.object({ configurationId: idSchema }),
    (input): FileSetDetail => scanFileSet(input.configurationId)
  )

  handle(CHANNELS.engineering.checkFileSet, idSchema, (configId): FileSetDetail => getFileSetDetail(configId))

  const pickInput = z
    .object({
      title: z.string().trim().max(80).optional(),
      defaultPath: z.string().trim().max(500).optional(),
      extensions: z.array(z.string().trim().min(1).max(12)).max(10).optional()
    })
    .optional()

  handle(CHANNELS.engineering.pickDir, pickInput, async (input): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: input?.title || '选择文件夹',
      defaultPath: input?.defaultPath || undefined,
      properties: ['openDirectory']
    }
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths[0] ?? null
  })

  handle(CHANNELS.engineering.pickFile, pickInput, async (input): Promise<string | null> => {
    const options: OpenDialogOptions = {
      title: input?.title || '选择文件',
      defaultPath: input?.defaultPath || undefined,
      properties: ['openFile'],
      filters: input?.extensions?.length ? [{ name: '指定类型', extensions: input.extensions }] : undefined
    }
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths[0] ?? null
  })

  handle(CHANNELS.engineering.openFile, z.string().max(500), async (absPath): Promise<void> => {
    const target = assertExistingPath(absPath, 'file')
    const message = await shell.openPath(target)
    if (message) throw new Error(message)
  })

  handle(CHANNELS.engineering.openFolder, z.string().max(500), async (absPath): Promise<void> => {
    const target = assertExistingPath(absPath, 'folder')
    const message = await shell.openPath(target)
    if (message) throw new Error(message)
  })
}