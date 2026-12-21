import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import { handle } from '@main/ipc/registerIpc'
import {
  createTask,
  getTask,
  getWorkcenterSummary,
  listCalendarEntries,
  listTaskEvents,
  listTasks,
  removeTask,
  setTaskStatus,
  snoozeTask,
  updateTask
} from '@features/workcenter/main/tasksRepo'
import {
  archiveInbox,
  captureInbox,
  convertInboxToTask,
  listInbox,
  removeInbox,
  restoreInbox
} from '@features/workcenter/main/inboxRepo'
import type { WorkcenterOverview } from '@features/workcenter/types'

const taskType = z.enum(['general', 'project', 'tech', 'purchase', 'document', 'inspection', 'service'])
const priority = z.enum(['low', 'medium', 'high', 'urgent'])
const status = z.enum(['todo', 'in_progress', 'waiting', 'done', 'cancelled'])
const view = z.enum(['today', 'upcoming', 'overdue', 'waiting', 'done', 'all'])
const nullableText = (max: number) => z.string().max(max).nullable().optional()
const optionalIso = z.string().max(40).nullable().optional()

const taskCreateSchema = z.object({
  title: z.string().trim().min(1, '任务标题不能为空').max(200, '任务标题不能超过 200 个字'),
  description: nullableText(4000),
  taskType: taskType.optional(),
  priority: priority.optional(),
  status: status.optional(),
  startAt: optionalIso,
  dueAt: optionalIso,
  projectId: nullableText(100),
  sourceModule: nullableText(40),
  sourceRef: nullableText(120),
  starred: z.boolean().optional()
})

const taskPatchSchema = z.object({
  id: z.string().min(1).max(100),
  title: z.string().trim().min(1, '任务标题不能为空').max(200).optional(),
  description: nullableText(4000),
  taskType: taskType.optional(),
  priority: priority.optional(),
  status: status.optional(),
  startAt: optionalIso,
  dueAt: optionalIso,
  projectId: nullableText(100),
  starred: z.boolean().optional()
})

const taskQuerySchema = z
  .object({
    view: view.optional(),
    keyword: z.string().max(120).optional(),
    projectId: z.string().max(100).optional(),
    status: status.optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
    limit: z.number().int().min(1).max(500).optional()
  })
  .optional()

const inboxKind = z.enum(['note', 'issue', 'idea', 'customer', 'file'])

export function registerWorkcenterIpc(): void {
  handle(CHANNELS.workcenter.overview, z.undefined(), (): WorkcenterOverview => {
    const summary = getWorkcenterSummary()
    return {
      generatedAt: new Date().toISOString(),
      summary,
      todayTasks: listTasks({ view: 'today', limit: 50 }),
      overdueTasks: listTasks({ view: 'overdue', limit: 50 }),
      upcomingTasks: listTasks({ view: 'upcoming', limit: 50 }),
      inbox: listInbox('inbox').slice(0, 20)
    }
  })
  handle(CHANNELS.workcenter.tasks, taskQuerySchema, (query) => listTasks(query ?? {}))
  handle(CHANNELS.workcenter.taskDetail, z.string().min(1).max(100), (id) => getTask(id))
  handle(CHANNELS.workcenter.taskCreate, taskCreateSchema, (input) => createTask(input), { syncNotification: true })
  handle(CHANNELS.workcenter.taskUpdate, taskPatchSchema, (patch) => updateTask(patch), { syncNotification: true })
  handle(CHANNELS.workcenter.taskSetStatus, z.object({ id: z.string().min(1).max(100), status }), (input) =>
    setTaskStatus(input.id, input.status), { syncNotification: true }
  )
  handle(
    CHANNELS.workcenter.taskSnooze,
    z.object({ id: z.string().min(1).max(100), days: z.number().int().min(1).max(365).optional() }),
    (input) => snoozeTask(input.id, input.days ?? 1), { syncNotification: true }
  )
  handle(CHANNELS.workcenter.taskRemove, z.string().min(1).max(100), (id) => removeTask(id), { syncNotification: true })
  handle(CHANNELS.workcenter.taskEvents, z.string().min(1).max(100), (id) => listTaskEvents(id))

  handle(
    CHANNELS.workcenter.inbox,
    z.enum(['inbox', 'converted', 'archived', 'all']).optional(),
    (status) => listInbox(status ?? 'inbox')
  )
  handle(
    CHANNELS.workcenter.inboxCapture,
    z.object({
      content: z.string().trim().min(1, '先写点内容再记下来').max(2000, '一条快速记录不能超过 2000 个字'),
      kind: inboxKind.optional()
    }),
    (input) => captureInbox(input.content, input.kind ?? 'note'), { syncNotification: true }
  )
  handle(
    CHANNELS.workcenter.inboxConvert,
    z.object({
      id: z.string().min(1).max(100),
      input: z
        .object({
          title: z.string().trim().min(1).max(200).optional(),
          description: nullableText(4000),
          taskType: taskType.optional(),
          priority: priority.optional(),
          startAt: optionalIso,
          dueAt: optionalIso,
          projectId: nullableText(100)
        })
        .optional()
    }),
    (input) => convertInboxToTask(input.id, input.input ?? {}), { syncNotification: true }
  )
  handle(CHANNELS.workcenter.inboxArchive, z.string().min(1).max(100), (id) => archiveInbox(id), { syncNotification: true })
  handle(CHANNELS.workcenter.inboxRestore, z.string().min(1).max(100), (id) => restoreInbox(id), { syncNotification: true })
  handle(CHANNELS.workcenter.inboxRemove, z.string().min(1).max(100), (id) => removeInbox(id), { syncNotification: true })

  handle(
    CHANNELS.workcenter.calendar,
    z.object({ from: z.string().min(1).max(40), to: z.string().min(1).max(40) }),
    (input) => listCalendarEntries(input.from, input.to)
  )
}