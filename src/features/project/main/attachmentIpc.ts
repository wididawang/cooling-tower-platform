import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { Attachment } from '@shared/types'
import {
  addAttachments,
  archiveAttachment,
  listAttachments,
  revealAttachment,
  setAttachmentRev
} from '@features/project/main/attachmentService'
import { handle } from '@main/ipc/registerIpc'

const categorySchema = z.enum(['contract', 'scheme', 'drawing3d', 'cad', 'excel', 'photo', 'other'])

const listSchema = z.object({
  projectId: z.string().min(1, '缺少项目 ID'),
  category: categorySchema.optional()
})

const addSchema = z.object({
  projectId: z.string().min(1, '缺少项目 ID'),
  category: categorySchema
})

const revSchema = z.object({
  id: z.string().min(1, '缺少附件 ID'),
  rev: z.string().max(30, '版本号不能超过 30 个字符').nullable()
})

const idSchema = z.string().min(1, '缺少附件 ID')

export function registerAttachmentIpc(): void {
  handle(CHANNELS.attachment.list, listSchema, (input): Promise<Attachment[]> =>
    listAttachments(input.projectId, input.category)
  )

  handle(CHANNELS.attachment.add, addSchema, (input): Promise<Attachment[]> =>
    addAttachments(input.projectId, input.category)
  )

  handle(CHANNELS.attachment.remove, idSchema, (id): Promise<Attachment> => archiveAttachment(id))

  handle(CHANNELS.attachment.reveal, idSchema, (id): Promise<void> => revealAttachment(id))

  handle(CHANNELS.attachment.setRev, revSchema, (input): Promise<Attachment> => setAttachmentRev(input.id, input.rev))
}
