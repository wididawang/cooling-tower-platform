import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { createTask } from '@features/workcenter/main/tasksRepo'
import type { InboxItem, InboxKind, Task, TaskInput } from '@features/workcenter/types'

export const INBOX_KINDS: InboxKind[] = ['note', 'issue', 'idea', 'customer', 'file']

interface InboxRow {
  id: string
  content: string
  kind: string
  status: string
  converted_ref: string | null
  created_at: string
  updated_at: string
}

function mapInbox(row: InboxRow): InboxItem {
  return {
    id: row.id,
    content: row.content,
    kind: (INBOX_KINDS.includes(row.kind as InboxKind) ? row.kind : 'note') as InboxKind,
    status: (row.status === 'converted' || row.status === 'archived' ? row.status : 'inbox') as InboxItem['status'],
    convertedRef: row.converted_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getRow(id: string): InboxRow {
  const row = getDb().prepare('SELECT * FROM inbox_items WHERE id = ?').get(id) as unknown as InboxRow | undefined
  if (!row) throw new AppError('收件记录不存在')
  return row
}

export function listInbox(status: 'inbox' | 'converted' | 'archived' | 'all' = 'inbox'): InboxItem[] {
  const db = getDb()
  const rows =
    status === 'all'
      ? (db.prepare('SELECT * FROM inbox_items ORDER BY created_at DESC LIMIT 300').all() as unknown as InboxRow[])
      : (db
          .prepare('SELECT * FROM inbox_items WHERE status = ? ORDER BY created_at DESC LIMIT 300')
          .all(status) as unknown as InboxRow[])
  return rows.map(mapInbox)
}

export function captureInbox(contentRaw: string, kind: InboxKind = 'note', now: Date = new Date()): InboxItem {
  const content = contentRaw.trim()
  if (!content) throw new AppError('先写点内容再记下来')
  if (content.length > 2000) throw new AppError('一条快速记录不能超过 2000 个字')
  if (!INBOX_KINDS.includes(kind)) throw new AppError('记录类型不合法')
  const id = randomUUID()
  const nowIso = now.toISOString()
  getDb()
    .prepare('INSERT INTO inbox_items (id, content, kind, status, converted_ref, created_at, updated_at) VALUES (?, ?, ?, \'inbox\', NULL, ?, ?)')
    .run(id, content, kind, nowIso, nowIso)
  return mapInbox(getRow(id))
}

export function getInbox(id: string): InboxItem {
  return mapInbox(getRow(id))
}

/** 收件转任务：同一事务里创建任务并把收件标记为已转化，保留来源关系 */
export function convertInboxToTask(id: string, input: Partial<TaskInput> = {}, now: Date = new Date()): Task {
  const row = getRow(id)
  if (row.status !== 'inbox') throw new AppError('这条记录已处理，不能重复转任务')
  const firstLine = row.content.split(/\r?\n/)[0]?.trim() ?? ''
  const title = (input.title?.trim() || firstLine || '收件箱事项').slice(0, 200)
  const description = input.description !== undefined ? input.description : row.content
  const kindToType: Record<string, TaskInput['taskType']> = {
    note: 'general',
    issue: 'tech',
    idea: 'general',
    customer: 'project',
    file: 'document'
  }
  let created: Task | null = null
  const tx = getDb().transaction(() => {
    created = createTask(
      {
        ...input,
        title,
        description,
        taskType: input.taskType ?? kindToType[row.kind] ?? 'general',
        sourceModule: 'inbox',
        sourceRef: id
      },
      now
    )
    getDb()
      .prepare("UPDATE inbox_items SET status = 'converted', converted_ref = ?, updated_at = ? WHERE id = ?")
      .run(created.id, now.toISOString(), id)
  })
  tx()
  return created as unknown as Task
}

export function archiveInbox(id: string, now: Date = new Date()): InboxItem {
  const row = getRow(id)
  if (row.status === 'converted') throw new AppError('已转任务的记录不能再归档')
  getDb().prepare("UPDATE inbox_items SET status = 'archived', updated_at = ? WHERE id = ?").run(now.toISOString(), id)
  return getInbox(id)
}

export function restoreInbox(id: string, now: Date = new Date()): InboxItem {
  const row = getRow(id)
  if (row.status === 'converted') throw new AppError('已转任务的记录不能恢复为待整理')
  getDb().prepare("UPDATE inbox_items SET status = 'inbox', updated_at = ? WHERE id = ?").run(now.toISOString(), id)
  return getInbox(id)
}

export function removeInbox(id: string): void {
  const row = getRow(id)
  if (row.status === 'converted') throw new AppError('已转任务的记录不能删除，请到任务中心处理')
  getDb().prepare('DELETE FROM inbox_items WHERE id = ?').run(id)
}