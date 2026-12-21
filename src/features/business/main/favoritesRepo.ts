import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import type { FavoriteItem, RecentViewItem } from '@features/business/types'

interface FavoriteRow {
  id: string
  entity_type: string
  entity_id: string
  title: string
  route: string
  created_at: string
}

interface RecentRow {
  id: string
  entity_type: string
  entity_id: string
  title: string
  route: string
  viewed_at: string
}

function requireValue(value: string, label: string): string {
  const text = value.trim()
  if (!text) throw new AppError(`${label}不能为空`)
  if (text.length > 300) throw new AppError(`${label}过长`)
  return text
}

export function listFavorites(): FavoriteItem[] {
  const rows = getDb().prepare('SELECT * FROM favorites ORDER BY created_at DESC LIMIT 100').all() as unknown as FavoriteRow[]
  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    title: row.title,
    route: row.route,
    createdAt: row.created_at
  }))
}

export function toggleFavorite(
  input: { entityType: string; entityId: string; title: string; route: string },
  now: Date = new Date()
): { active: boolean } {
  const entityType = requireValue(input.entityType, '对象类型')
  const entityId = requireValue(input.entityId, '对象编号')
  const title = requireValue(input.title, '标题')
  const route = requireValue(input.route, '跳转地址')
  const db = getDb()
  const existing = db.prepare('SELECT id FROM favorites WHERE entity_type = ? AND entity_id = ?').get(entityType, entityId) as
    | { id: string }
    | undefined
  if (existing) {
    db.prepare('DELETE FROM favorites WHERE id = ?').run(existing.id)
    return { active: false }
  }
  db.prepare('INSERT INTO favorites (id, entity_type, entity_id, title, route, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    randomUUID(),
    entityType,
    entityId,
    title,
    route,
    now.toISOString()
  )
  return { active: true }
}

export function recordRecentView(
  input: { entityType: string; entityId: string; title: string; route: string },
  now: Date = new Date()
): void {
  const entityType = requireValue(input.entityType, '对象类型')
  const entityId = requireValue(input.entityId, '对象编号')
  const title = requireValue(input.title, '标题')
  const route = requireValue(input.route, '跳转地址')
  const db = getDb()
  const nowIso = now.toISOString()
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO recent_views (id, entity_type, entity_id, title, route, viewed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(entity_type, entity_id) DO UPDATE SET title = excluded.title, route = excluded.route, viewed_at = excluded.viewed_at`
    ).run(randomUUID(), entityType, entityId, title, route, nowIso)
    // 只保留最近 30 条，防止无限增长
    db.prepare('DELETE FROM recent_views WHERE id NOT IN (SELECT id FROM recent_views ORDER BY viewed_at DESC LIMIT 30)').run()
  })
  run()
}

export function listRecentViews(limit = 12): RecentViewItem[] {
  const safeLimit = Math.min(Math.max(limit, 1), 50)
  const rows = getDb().prepare('SELECT * FROM recent_views ORDER BY viewed_at DESC LIMIT ?').all(safeLimit) as unknown as RecentRow[]
  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    title: row.title,
    route: row.route,
    viewedAt: row.viewed_at
  }))
}