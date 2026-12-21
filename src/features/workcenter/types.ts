import type { Result } from '@shared/result'

export type TaskType = 'general' | 'project' | 'tech' | 'purchase' | 'document' | 'inspection' | 'service'
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent'
export type TaskStatus = 'todo' | 'in_progress' | 'waiting' | 'done' | 'cancelled'
export type TaskView = 'today' | 'upcoming' | 'overdue' | 'waiting' | 'done' | 'all'
export type InboxKind = 'note' | 'issue' | 'idea' | 'customer' | 'file'

export interface Task {
  id: string
  title: string
  description: string | null
  taskType: TaskType
  priority: TaskPriority
  status: TaskStatus
  startAt: string | null
  dueAt: string | null
  completedAt: string | null
  projectId: string | null
  projectCode: string | null
  projectName: string | null
  sourceModule: string | null
  sourceRef: string | null
  ownerLabel: string
  starred: boolean
  createdAt: string
  updatedAt: string
}

export interface TaskInput {
  title: string
  description?: string | null
  taskType?: TaskType
  priority?: TaskPriority
  status?: TaskStatus
  startAt?: string | null
  dueAt?: string | null
  projectId?: string | null
  sourceModule?: string | null
  sourceRef?: string | null
  starred?: boolean
}

export interface TaskPatch {
  id: string
  title?: string
  description?: string | null
  taskType?: TaskType
  priority?: TaskPriority
  status?: TaskStatus
  startAt?: string | null
  dueAt?: string | null
  projectId?: string | null
  starred?: boolean
}

export interface TaskQuery {
  view?: TaskView
  keyword?: string
  projectId?: string
  status?: TaskStatus
  from?: string
  to?: string
  limit?: number
}

export interface TaskEvent {
  id: number
  taskId: string
  action: string
  detail: string | null
  createdAt: string
}

export interface InboxItem {
  id: string
  content: string
  kind: InboxKind
  status: 'inbox' | 'converted' | 'archived'
  convertedRef: string | null
  createdAt: string
  updatedAt: string
}

export interface WorkcenterSummary {
  todayCount: number
  overdueCount: number
  upcomingCount: number
  waitingCount: number
  inboxCount: number
  doneTodayCount: number
  openTotal: number
}

export interface WorkcenterOverview {
  generatedAt: string
  summary: WorkcenterSummary
  todayTasks: Task[]
  overdueTasks: Task[]
  upcomingTasks: Task[]
  inbox: InboxItem[]
}

export interface CalendarEntry {
  id: string
  kind: 'task' | 'purchase' | 'milestone' | 'quality' | 'aftersales'
  title: string
  date: string
  status: string | null
  priority: TaskPriority | null
  subtitle: string | null
  route: string
}

export interface WorkcenterApi {
  overview: () => Promise<Result<WorkcenterOverview>>
  tasks: (query?: TaskQuery) => Promise<Result<Task[]>>
  taskDetail: (id: string) => Promise<Result<Task>>
  taskCreate: (input: TaskInput) => Promise<Result<Task>>
  taskUpdate: (patch: TaskPatch) => Promise<Result<Task>>
  taskSetStatus: (id: string, status: TaskStatus) => Promise<Result<Task>>
  taskSnooze: (id: string, days?: number) => Promise<Result<Task>>
  taskRemove: (id: string) => Promise<Result<void>>
  taskEvents: (taskId: string) => Promise<Result<TaskEvent[]>>
  inbox: (status?: 'inbox' | 'converted' | 'archived' | 'all') => Promise<Result<InboxItem[]>>
  inboxCapture: (content: string, kind?: InboxKind) => Promise<Result<InboxItem>>
  inboxConvert: (id: string, input?: Partial<TaskInput>) => Promise<Result<Task>>
  inboxArchive: (id: string) => Promise<Result<InboxItem>>
  inboxRestore: (id: string) => Promise<Result<InboxItem>>
  inboxRemove: (id: string) => Promise<Result<void>>
  calendar: (from: string, to: string) => Promise<Result<CalendarEntry[]>>
}