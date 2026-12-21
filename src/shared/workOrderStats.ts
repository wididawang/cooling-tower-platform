/**
 * 售后工单统计：只做纯计算，不碰数据库。
 * - 平均关闭天数：优先取事件日志里该工单首次“关闭工单”事件时间减去建单时间，可逐条复核；
 * - 历史工单缺少关闭事件时，回退 createdAt → updatedAt 估算，并单独计数，汇总里标注“含估算”。
 */
import { LEGACY_WORK_ORDER_CLOSE_ACTIONS, WORK_ORDER_ACTION } from '@shared/ledgerLabels'

export interface WorkOrderLike {
  status: string
  createdAt: string
  updatedAt: string
}

export interface EntityEventLike {
  /** 工单 / 检验记录 id */
  entityId: string
  action: string
  createdAt: string
}

export interface WorkOrderStats {
  total: number
  open: number
  closed: number
  avgCloseDays: number | null
}

export interface WorkOrderEventStats extends WorkOrderStats {
  /** 已关闭工单里按首次关闭事件精确计算的条数 */
  eventSamples: number
  /** 已关闭工单里缺关闭事件、回退 createdAt → updatedAt 估算的条数 */
  estimatedSamples: number
  /** 回退估算的已关闭工单里，无法识别的动作及出现条数；用于把未知历史 action 暴露出来 */
  unknownActions: Record<string, number>
}

/**
 * 关闭事件兼容集：当前统一写 WORK_ORDER_ACTION.closed（'关闭工单'），
 * 旧数据里可能只有历史兼容名单里的 '关闭'，按精确 action 列举兼容，不做模糊匹配。
 */
export const KNOWN_CLOSE_ACTIONS: readonly string[] = [WORK_ORDER_ACTION.closed, ...LEGACY_WORK_ORDER_CLOSE_ACTIONS]

/** 售后工单全部已知动作（正常流程动作 + 历史关闭动作）；不在其中的事件会被归为未知动作 */
export const KNOWN_WORK_ORDER_ACTIONS: readonly string[] = [...Object.values(WORK_ORDER_ACTION), ...LEGACY_WORK_ORDER_CLOSE_ACTIONS]

/** 按传入的关闭 action 精确归一：默认口径兼容已知全量；其它模块（如质量）只认自己传入的常量 */
export function closeActionsFor(closeAction: string = WORK_ORDER_ACTION.closed): readonly string[] {
  return closeAction === WORK_ORDER_ACTION.closed ? KNOWN_CLOSE_ACTIONS : [closeAction]
}

const DAY_MS = 24 * 60 * 60 * 1000

const round1 = (value: number): number => Math.round(value * 10) / 10

/** 旧口径：按 createdAt → updatedAt 估算（只保留给历史数据兜底） */
export function summarizeWorkOrders<T extends WorkOrderLike>(orders: T[]): WorkOrderStats {
  let open = 0
  let closed = 0
  let sum = 0
  let samples = 0

  for (const order of orders) {
    if (order.status !== 'closed') {
      open += 1
      continue
    }
    closed += 1
    const start = Date.parse(order.createdAt)
    const end = Date.parse(order.updatedAt)
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      sum += (end - start) / DAY_MS
      samples += 1
    }
  }

  return {
    total: orders.length,
    open,
    closed,
    avgCloseDays: samples > 0 ? round1(sum / samples) : null
  }
}

/** 事件口径：已关闭工单取首次关闭事件时间减建单时间；缺关闭事件的回退旧算法并计入 estimatedSamples */
export function summarizeWorkOrdersByEvents<T extends WorkOrderLike & { id: string }>(
  orders: T[],
  events: EntityEventLike[],
  closeAction: string = WORK_ORDER_ACTION.closed
): WorkOrderEventStats {
  const firstCloseAt = new Map<string, number>()
  const eventsByEntity = new Map<string, EntityEventLike[]>()
  const acceptedActions = new Set(closeActionsFor(closeAction))
  for (const event of events) {
    const list = eventsByEntity.get(event.entityId)
    if (list) list.push(event)
    else eventsByEntity.set(event.entityId, [event])
    if (!acceptedActions.has(event.action)) continue
    const time = Date.parse(event.createdAt)
    if (!Number.isFinite(time)) continue
    const prev = firstCloseAt.get(event.entityId)
    if (prev === undefined || time < prev) firstCloseAt.set(event.entityId, time)
  }

  const knownActions = new Set<string>([...KNOWN_WORK_ORDER_ACTIONS, ...acceptedActions])
  const unknownCounts = new Map<string, number>()

  let open = 0
  let closed = 0
  let sum = 0
  let samples = 0
  let eventSamples = 0
  let estimatedSamples = 0

  for (const order of orders) {
    if (order.status !== 'closed') {
      open += 1
      continue
    }
    closed += 1
    const start = Date.parse(order.createdAt)
    if (!Number.isFinite(start)) continue
    const closedAt = firstCloseAt.get(order.id)
    if (closedAt !== undefined && closedAt >= start) {
      sum += (closedAt - start) / DAY_MS
      samples += 1
      eventSamples += 1
      continue
    }
    // 回退估算时把该工单的未知动作按 action 归类，供口径说明与只读诊断定位
    for (const event of eventsByEntity.get(order.id) ?? []) {
      if (knownActions.has(event.action)) continue
      unknownCounts.set(event.action, (unknownCounts.get(event.action) ?? 0) + 1)
    }
    const end = Date.parse(order.updatedAt)
    if (Number.isFinite(end) && end >= start) {
      sum += (end - start) / DAY_MS
      samples += 1
      estimatedSamples += 1
    }
  }

  const unknownActions: Record<string, number> = {}
  for (const [action, count] of [...unknownCounts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'zh-CN'))) {
    unknownActions[action] = count
  }

  return {
    total: orders.length,
    open,
    closed,
    avgCloseDays: samples > 0 ? round1(sum / samples) : null,
    eventSamples,
    estimatedSamples,
    unknownActions
  }
}

/** 导出/打印汇总“口径”列的统一说明文字 */
export function closeDaysCaliber(stats: { estimatedSamples: number; unknownActions?: Record<string, number> }): string {
  const base = '已关闭工单按首次关闭事件时间减建单时间计算'
  const entries = Object.entries(stats.unknownActions ?? {})
  const unknownText =
    entries.length > 0
      ? `（未知动作：${entries
          .slice(0, 3)
          .map(([action, count]) => `${action}×${count}`)
          .join('、')}${entries.length > 3 ? '等' : ''}）`
      : ''
  return stats.estimatedSamples > 0
    ? `${base}；含估算：${stats.estimatedSamples} 条缺少关闭事件，按 createdAt → updatedAt 估算${unknownText}`
    : `${base}${unknownText}`
}