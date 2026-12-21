import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { InboxItem, InboxKind, Project, TaskPriority, TaskType } from '@shared/types'
import Modal from '@renderer/components/Modal'
import { formatDateTime } from '@renderer/utils/format'
import { runAction } from './actions'
import {
  fromLocalInput,
  INBOX_KIND_DEFAULT_TYPE,
  INBOX_KIND_LABELS,
  notifyWorkcenterChanged,
  PRIORITY_LABELS,
  TASK_TYPE_LABELS
} from './labels'
import { PageTemplate } from '@renderer/components/ui'

type InboxTab = 'inbox' | 'archived' | 'converted' | 'all'

const TABS: { key: InboxTab; label: string }[] = [
  { key: 'inbox', label: '待整理' },
  { key: 'archived', label: '已归档' },
  { key: 'converted', label: '已转任务' },
  { key: 'all', label: '全部' }
]
const KINDS: InboxKind[] = ['note', 'issue', 'idea', 'customer', 'file']
const TASK_TYPES: TaskType[] = ['general', 'project', 'tech', 'purchase', 'document', 'inspection', 'service']
const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent']

function kindChip(kind: InboxKind): string {
  if (kind === 'issue') return 'chip chip-danger'
  if (kind === 'idea') return 'chip chip-purple'
  if (kind === 'customer') return 'chip chip-blue'
  if (kind === 'file') return 'chip chip-cyan'
  return 'chip chip-muted'
}

export default function InboxPage(): JSX.Element {
  const navigate = useNavigate()
  const [tab, setTab] = useState<InboxTab>('inbox')
  const [items, setItems] = useState<InboxItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [content, setContent] = useState('')
  const [kind, setKind] = useState<InboxKind>('note')
  const [capturing, setCapturing] = useState(false)

  const [projects, setProjects] = useState<Project[]>([])
  const [convertTarget, setConvertTarget] = useState<InboxItem | null>(null)
  const [convertTitle, setConvertTitle] = useState('')
  const [convertType, setConvertType] = useState<TaskType>('general')
  const [convertPriority, setConvertPriority] = useState<TaskPriority>('medium')
  const [convertDue, setConvertDue] = useState('')
  const [convertProjectId, setConvertProjectId] = useState('')
  const [converting, setConverting] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<InboxItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [picking, setPicking] = useState(false)
  const [attachments, setAttachments] = useState<Record<string, { id: string; fileName: string; sizeBytes: number }[]>>({})

  const reload = useCallback((): void => setRefreshTick((value) => value + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    window.api.workcenter
      .inbox(tab)
      .then((response) => {
        if (cancelled) return
        if (response.ok) {
          setItems(response.data)
          setError(null)
        } else {
          setError(response.error)
        }
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : '读取收件箱失败')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tab, refreshTick])

  useEffect(() => {
    let cancelled = false
    const fileItems = items.filter((item) => item.kind === 'file')
    if (fileItems.length === 0) {
      setAttachments({})
      return
    }
    Promise.all(
      fileItems.map(async (item) => {
        const response = await window.api.business.inbox.attachments(item.id)
        return [item.id, response.ok ? response.data : []] as const
      })
    )
      .then((entries) => {
        if (cancelled) return
        const next: Record<string, { id: string; fileName: string; sizeBytes: number }[]> = {}
        for (const [key, list] of entries) next[key] = list
        setAttachments(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [items])

  const pickFiles = async (): Promise<void> => {
    if (picking) return
    setPicking(true)
    try {
      const response = await window.api.business.inbox.pickFiles()
      if (!response.ok) {
        setError(response.error)
      } else if (response.data && response.data.added > 0) {
        if (tab !== 'inbox' && tab !== 'all') setTab('inbox')
        reload()
        notifyWorkcenterChanged()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '添加文件失败')
    } finally {
      setPicking(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    window.api.project
      .list()
      .then((response) => {
        if (!cancelled && response.ok) setProjects(response.data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const capture = async (): Promise<void> => {
    const text = content.trim()
    if (!text || capturing) return
    setCapturing(true)
    try {
      const created = await runAction(window.api.workcenter.inboxCapture(text, kind), '已记入收件箱')
      if (created) {
        setContent('')
        setKind('note')
        if (tab !== 'inbox' && tab !== 'all') setTab('inbox')
        reload()
        notifyWorkcenterChanged()
      }
    } finally {
      setCapturing(false)
    }
  }

  const openConvert = (item: InboxItem): void => {
    setConvertTarget(item)
    setConvertTitle((item.content.split(/\r?\n/)[0] ?? '').trim().slice(0, 200) || '收件箱事项')
    setConvertType(INBOX_KIND_DEFAULT_TYPE[item.kind])
    setConvertPriority('medium')
    setConvertDue('')
    setConvertProjectId('')
  }

  const confirmConvert = async (): Promise<void> => {
    if (!convertTarget || converting) return
    if (!convertTitle.trim()) return
    setConverting(true)
    try {
      const task = await runAction(
        window.api.workcenter.inboxConvert(convertTarget.id, {
          title: convertTitle.trim(),
          taskType: convertType,
          priority: convertPriority,
          dueAt: fromLocalInput(convertDue),
          projectId: convertProjectId || null
        }),
        '已转为任务，可在任务中心跟进'
      )
      if (task) {
        setConvertTarget(null)
        reload()
        notifyWorkcenterChanged()
      }
    } finally {
      setConverting(false)
    }
  }

  const archive = async (item: InboxItem): Promise<void> => {
    const updated = await runAction(window.api.workcenter.inboxArchive(item.id), '已归档')
    if (updated) {
      reload()
      notifyWorkcenterChanged()
    }
  }

  const restore = async (item: InboxItem): Promise<void> => {
    const updated = await runAction(window.api.workcenter.inboxRestore(item.id), '已恢复到待整理')
    if (updated) {
      reload()
      notifyWorkcenterChanged()
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      const response = await window.api.workcenter.inboxRemove(deleteTarget.id)
      if (response.ok) {
        setDeleteTarget(null)
        reload()
        notifyWorkcenterChanged()
      } else {
        await runAction(Promise.resolve(response))
      }
    } finally {
      setDeleting(false)
    }
  }

  const tabCounts = useMemo(() => (tab === 'inbox' ? items.length : null), [items, tab])

  return (
    <PageTemplate
      variant="list"
      eyebrow="QUICK CAPTURE"
      title="快速收件箱"
      description="想到什么先记下来，不打断当前工作；有空再整理成任务或归档"
      actions={
        <button type="button" className="btn" onClick={() => navigate('/tasks')}>
          去任务中心 →
        </button>
      }
    >

      {/* 快速记录 */}
      <div className="tech-panel p-3">
        <textarea
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              void capture()
            }
          }}
          rows={3}
          maxLength={2000}
          placeholder="记一条：客户电话里说的要求、采购没到货、图纸要改的地方…（Ctrl + Enter 保存）"
          aria-label="收件内容"
          className="input h-auto min-h-[76px] w-full resize-y py-2 leading-5"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] text-slate-400">类型</span>
            {KINDS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setKind(item)}
                className={`h-7 rounded-full border px-2.5 text-[11.5px] transition-colors ${
                  kind === item
                    ? 'border-[rgba(53,208,223,0.5)] bg-[rgba(53,208,223,0.14)] font-medium text-[#8be7f1]'
                    : 'border-line bg-[#0b1b2a] text-slate-500 hover:border-brand/40 hover:text-slate-800'
                }`}
              >
                {INBOX_KIND_LABELS[item]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="num text-[11px] text-slate-400">{content.length}/2000</span>
            <button type="button" className="btn-primary h-8" disabled={capturing || !content.trim()} onClick={() => void capture()}>
              {capturing ? '记录中…' : '记下来'}
            </button>
          </div>
        </div>
      </div>

      {/* 状态切换 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-ctl border px-3 text-[12.5px] transition-colors ${
                tab === item.key
                  ? 'border-[rgba(53,208,223,0.42)] bg-[rgba(53,208,223,0.12)] font-medium text-slate-900'
                  : 'border-transparent text-slate-500 hover:bg-white/5 hover:text-slate-800'
              }`}
            >
              {item.label}
              {item.key === 'inbox' && tabCounts !== null ? (
                <span className="num rounded-full bg-[#0b1b2a] px-1.5 py-0.5 text-[10px] leading-none text-slate-500">{tabCounts}</span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-primary h-8" disabled={picking} onClick={() => void pickFiles()}>
            {picking ? '选择中…' : '添加文件'}
          </button>
          <button type="button" className="btn h-8" onClick={() => reload()} disabled={loading}>
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-ctl border border-[#f06b78]/40 bg-[#f06b78]/10 px-3 py-2.5 text-[12px] text-[#ffb4bc]">
          读取收件箱失败：{error}
        </div>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2].map((item) => (
            <div key={item} className="skeleton h-[88px] w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="tech-panel flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <div className="text-[13px] font-medium text-slate-800">
            {tab === 'inbox' ? '收件箱是空的' : tab === 'archived' ? '还没有归档记录' : tab === 'converted' ? '还没有转成任务的记录' : '还没有收件记录'}
          </div>
          <div className="text-[12px] text-slate-400">在上方输入一条内容并点「记下来」，先收集，再整理。</div>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.id} className="tech-panel p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={kindChip(item.kind)}>{INBOX_KIND_LABELS[item.kind]}</span>
                    <span className="num text-[11px] text-slate-400">{formatDateTime(item.createdAt)}</span>
                    {item.status === 'archived' ? <span className="chip chip-muted">已归档</span> : null}
                    {item.status === 'converted' ? <span className="chip chip-ok">已转任务</span> : null}
                  </div>
                  <div className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-800">{item.content}</div>
                  {(attachments[item.id] ?? []).length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {(attachments[item.id] ?? []).map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          className="rounded-full border border-line bg-[#0b1b2a] px-2.5 py-1 text-[11px] text-slate-600 transition-colors hover:border-brand/50 hover:text-slate-800"
                          title="点击打开附件副本"
                          onClick={() => {
                            void window.api.business.inbox.openAttachment(att.id).then((res) => {
                              if (!res.ok) setError(res.error)
                            })
                          }}
                        >
                          附件：{att.fileName}（{Math.max(1, Math.round(att.sizeBytes / 1024))} KB）
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {item.status === 'inbox' ? (
                    <>
                      <button type="button" className="btn-primary h-7 px-2.5 text-[12px]" onClick={() => openConvert(item)}>
                        转为任务
                      </button>
                      <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={() => void archive(item)}>
                        归档
                      </button>
                      <button type="button" className="btn-ghost h-7 px-2 text-[12px] text-[#ff9aa5]" onClick={() => setDeleteTarget(item)}>
                        删除
                      </button>
                    </>
                  ) : null}
                  {item.status === 'archived' ? (
                    <>
                      <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={() => void restore(item)}>
                        恢复到待整理
                      </button>
                      <button type="button" className="btn-ghost h-7 px-2 text-[12px] text-[#ff9aa5]" onClick={() => setDeleteTarget(item)}>
                        删除
                      </button>
                    </>
                  ) : null}
                  {item.status === 'converted' && item.convertedRef ? (
                    <button
                      type="button"
                      className="btn h-7 px-2.5 text-[12px]"
                      onClick={() => navigate(`/tasks?focus=${encodeURIComponent(item.convertedRef ?? '')}`)}
                    >
                      查看任务 →
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
          <div className="text-[11px] text-slate-400">共 {items.length} 条 · 已转任务的记录与对应任务保持关联，不会随收件箱删除</div>
        </div>
      )}

      {/* 转为任务弹窗 */}
      <Modal
        open={convertTarget !== null}
        title="把这条记录转为任务"
        width={520}
        onClose={() => {
          if (!converting) setConvertTarget(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={converting} onClick={() => setConvertTarget(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={converting || !convertTitle.trim()}
              onClick={() => void confirmConvert()}
            >
              {converting ? '创建中…' : '确认转为任务'}
            </button>
          </>
        }
      >
        {convertTarget ? (
          <div className="space-y-3">
            <div className="rounded-ctl border border-line bg-[#0b1b2a] px-3 py-2 text-[12px] leading-5 text-slate-500">
              <span className="mr-2 text-slate-400">原始记录：</span>
              <span className="whitespace-pre-wrap text-slate-700">{convertTarget.content}</span>
            </div>
            <div>
              <label className="label" htmlFor="inbox-convert-title">
                任务标题
              </label>
              <input
                id="inbox-convert-title"
                className="input"
                value={convertTitle}
                maxLength={200}
                onChange={(event) => setConvertTitle(event.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="inbox-convert-type">
                  类型
                </label>
                <select
                  id="inbox-convert-type"
                  className="input"
                  value={convertType}
                  onChange={(event) => setConvertType(event.target.value as TaskType)}
                >
                  {TASK_TYPES.map((item) => (
                    <option key={item} value={item}>
                      {TASK_TYPE_LABELS[item]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="inbox-convert-priority">
                  优先级
                </label>
                <select
                  id="inbox-convert-priority"
                  className="input"
                  value={convertPriority}
                  onChange={(event) => setConvertPriority(event.target.value as TaskPriority)}
                >
                  {PRIORITIES.map((item) => (
                    <option key={item} value={item}>
                      {PRIORITY_LABELS[item]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="inbox-convert-due">
                  截止时间（可留空）
                </label>
                <input
                  id="inbox-convert-due"
                  type="datetime-local"
                  className="input"
                  value={convertDue}
                  onChange={(event) => setConvertDue(event.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="inbox-convert-project">
                  关联项目（可选）
                </label>
                <select
                  id="inbox-convert-project"
                  className="input"
                  value={convertProjectId}
                  onChange={(event) => setConvertProjectId(event.target.value)}
                >
                  <option value="">不关联项目</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} · {project.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="text-[11px] leading-5 text-slate-400">
              转换后原始记录会作为任务说明保留，任务来源标记为「收件箱」，同时在数据库事务里写入一条创建日志。
            </div>
          </div>
        ) : null}
      </Modal>

      {/* 删除确认 */}
      <Modal
        open={deleteTarget !== null}
        title="删除这条收件记录"
        width={420}
        onClose={() => {
          if (!deleting) setDeleteTarget(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              取消
            </button>
            <button type="button" className="btn-danger" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? '删除中…' : '确认删除'}
            </button>
          </>
        }
      >
        <div className="text-[12px] leading-5 text-slate-500">
          删除后这条收件记录无法恢复；已转为任务的记录不能在这里删除，请到任务中心处理。
          {deleteTarget ? <div className="mt-2 line-clamp-3 rounded-ctl border border-line bg-[#0b1b2a] px-3 py-2 text-slate-700">{deleteTarget.content}</div> : null}
        </div>
      </Modal>
    </PageTemplate>
  )
}