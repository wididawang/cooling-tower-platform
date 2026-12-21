import { copyFileSync, existsSync, mkdirSync, statSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { app, dialog, shell } from 'electron'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { captureInbox } from '@features/workcenter/main/inboxRepo'
import type { InboxItem } from '@features/workcenter/types'

const MAX_FILE_BYTES = 100 * 1024 * 1024

function inboxRoot(): string {
  const root = path.join(app.getPath('userData'), 'inbox-files')
  mkdirSync(root, { recursive: true })
  return root
}

function safeFileName(name: string): string {
  const base = path.basename(name).replace(/[\\/:*?"<>|]/g, '_').trim()
  return (base || 'file').slice(0, 120)
}

/** 选择文件复制进应用管理目录，并在收件箱生成带附件的条目；不修改原文件 */
export function pickInboxFiles(): { added: number; items: InboxItem[] } | null {
  const picked = dialog.showOpenDialogSync({
    title: '选择要收进收件箱的文件',
    properties: ['openFile', 'multiSelections']
  })
  if (!picked || picked.length === 0) return null
  const root = inboxRoot()
  const db = getDb()
  const addedItems: InboxItem[] = []
  for (const source of picked) {
    if (!existsSync(source)) continue
    const stat = statSync(source)
    if (!stat.isFile()) continue
    if (stat.size > MAX_FILE_BYTES) throw new AppError(`文件「${path.basename(source)}」超过 100MB，未加入收件箱`)
    const originalName = path.basename(source)
    const relPath = `${randomUUID()}-${safeFileName(originalName)}`
    copyFileSync(source, path.join(root, relPath))
    const item = captureInbox(`文件：${originalName}`, 'file')
    db.prepare(
      'INSERT INTO inbox_attachments (id, inbox_id, file_name, rel_path, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(randomUUID(), item.id, originalName, relPath, stat.size, new Date().toISOString())
    addedItems.push(item)
  }
  return { added: addedItems.length, items: addedItems }
}

export function listInboxAttachments(inboxId: string): { id: string; fileName: string; sizeBytes: number; relPath: string }[] {
  const rows = getDb()
    .prepare('SELECT id, file_name, size_bytes, rel_path FROM inbox_attachments WHERE inbox_id = ? ORDER BY created_at')
    .all(inboxId) as unknown as { id: string; file_name: string; size_bytes: number; rel_path: string }[]
  return rows.map((row) => ({ id: row.id, fileName: row.file_name, sizeBytes: Number(row.size_bytes), relPath: row.rel_path }))
}

export async function openInboxAttachment(id: string): Promise<void> {
  const row = getDb().prepare('SELECT rel_path FROM inbox_attachments WHERE id = ?').get(id) as { rel_path: string } | undefined
  if (!row) throw new AppError('附件不存在')
  const root = path.resolve(inboxRoot())
  const target = path.resolve(root, row.rel_path)
  if (!target.startsWith(root + path.sep)) throw new AppError('附件路径不合法')
  if (!existsSync(target)) throw new AppError('附件文件已丢失')
  const error = await shell.openPath(target)
  if (error) throw new AppError(`打开附件失败：${error}`)
}