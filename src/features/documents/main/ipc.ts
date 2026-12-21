import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { TechDocumentInput } from '@features/documents/types'
import {
  archiveDocumentFiles,
  archiveDocumentFolder,
  changeDocumentStatus,
  checkDocumentFiles,
  createDocumentCategory,
  documentCategories,
  documentLogs,
  documentStatsSummary,
  duplicateDocumentReport,
  getDocumentDetail,
  openDocumentFile,
  pickDocumentFiles,
  pickDocumentFolder,
  purgeRemovedDocument,
  queryDocuments,
  removeDocumentFromIndex,
  restoreDocumentFromRemoved,
  revealDocumentFile,
  saveDocumentRecord,
  trashDocumentFile
} from '@features/documents/main/documentsService'
import { handle } from '@main/ipc/registerIpc'

const optionalText = (max = 200): z.ZodType<string | null> => z.string().max(max).nullable()
const idSchema = z.number().int().positive()

const querySchema = z
  .object({
    keyword: z.string().max(200).optional(),
    category: z.string().max(40).optional(),
    status: z.enum(['valid', 'void', 'all']).optional(),
    extGroup: z.string().max(20).optional(),
    fileState: z.enum(['all', 'exists', 'missing']).optional(),
    productModel: z.string().max(80).optional(),
    lifecycle: z.enum(['active', 'removed', 'all']).optional(),
    page: z.number().int().min(1).max(1_000_000).optional(),
    pageSize: z.number().int().min(10).max(500).optional()
  })
  .optional()

const saveSchema = z.object({
  id: idSchema.optional(),
  docCode: optionalText(80),
  title: z.string().trim().min(1, '资料名称不能为空').max(200),
  category: z.string().trim().min(1, '请选择分类').max(40),
  productModel: optionalText(120),
  projectId: optionalText(80),
  filePath: z.string().trim().min(1, '文件路径不能为空').max(600),
  version: optionalText(40),
  status: z.enum(['valid', 'void']),
  docDate: optionalText(40),
  source: optionalText(120),
  owner: optionalText(60),
  note: optionalText(1000)
})

export function registerDocumentsIpc(): void {
  handle(CHANNELS.documents.list, querySchema, (query) => queryDocuments(query))
  handle(CHANNELS.documents.detail, idSchema, (id) => getDocumentDetail(id))
  handle(CHANNELS.documents.stats, z.undefined(), () => documentStatsSummary())
  handle(CHANNELS.documents.categories, z.undefined(), () => documentCategories())
  handle(CHANNELS.documents.addCategory, z.string().trim().min(1).max(20), (name) => createDocumentCategory(name))
  handle(CHANNELS.documents.save, saveSchema, (input) => saveDocumentRecord(input as TechDocumentInput))
  handle(
    CHANNELS.documents.setStatus,
    z.object({ id: idSchema, status: z.enum(['valid', 'void']) }),
    (input) => changeDocumentStatus(input.id, input.status)
  )
  handle(CHANNELS.documents.removeIndex, idSchema, (id): void => removeDocumentFromIndex(id))
  handle(CHANNELS.documents.restoreIndex, idSchema, (id) => restoreDocumentFromRemoved(id))
  handle(CHANNELS.documents.purge, idSchema, (id): Promise<void> => purgeRemovedDocument(id))
  handle(CHANNELS.documents.duplicates, z.undefined(), () => duplicateDocumentReport())
  handle(CHANNELS.documents.trash, idSchema, (id): Promise<void> => trashDocumentFile(id))
  handle(CHANNELS.documents.checkIndex, z.undefined(), () => checkDocumentFiles())
  handle(CHANNELS.documents.open, idSchema, (id): Promise<void> => openDocumentFile(id))
  handle(CHANNELS.documents.reveal, idSchema, (id): Promise<void> => revealDocumentFile(id))
  handle(CHANNELS.documents.pickFiles, z.undefined(), (): Promise<string[]> => pickDocumentFiles())
  handle(CHANNELS.documents.pickFolder, z.undefined(), (): Promise<string | null> => pickDocumentFolder())
  handle(
    CHANNELS.documents.archiveFiles,
    z.object({ paths: z.array(z.string().min(1).max(600)).min(1).max(3000), category: z.string().max(40).optional() }),
    (input) => archiveDocumentFiles(input.paths, input.category)
  )
  handle(
    CHANNELS.documents.archiveFolder,
    z.object({ dir: z.string().min(1).max(600), category: z.string().max(40).optional() }),
    (input) => archiveDocumentFolder(input.dir, input.category)
  )
  handle(CHANNELS.documents.logs, idSchema, (id) => documentLogs(id))
}