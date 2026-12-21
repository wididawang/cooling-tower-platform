import { useEffect, useMemo, useState } from 'react'
import { FILE_KIND_LABELS, FILE_KINDS, searchKeywordVariants } from '@shared/constants'
import type { FileKind, Workspace, WorkspaceFile, WorkspaceFilePage } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { useWorkspaceStore } from '@features/workspace/ui/store'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import { PageTemplate } from '@renderer/components/ui'

const KIND_BADGE: Record<FileKind, string> = {
  inventor: 'bg-[#eef4fb] text-[#1e5aa8]',
  cad: 'bg-[#f3eefb] text-[#5b3aa8]',
  sheet: 'bg-[#eaf7ef] text-[#1e7a3f]',
  doc: 'bg-[#fdf2e6] text-[#9a5b12]',
  pdf: 'bg-[#fdecec] text-[#a83333]',
  image: 'bg-[#eef7f8] text-[#16697a]',
  model3d: 'bg-[#f1f0fb] text-[#4740a0]',
  archive: 'bg-[#f1f3f5] text-[#5c6670]',
  other: 'bg-[#f1f3f5] text-[#5c6670]'
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 命中片段加底色，让用户一眼看见 100T 匹配在哪 */
function Highlight({ text, keyword }: { text: string; keyword: string }): JSX.Element {
  const trimmed = keyword.trim()
  if (!trimmed) return <>{text}</>
  const tokens = trimmed.split(/\s+/).filter((token) => token.length > 0)
  const sources = tokens.flatMap((token) => searchKeywordVariants(token)).map(escapeRegExp)
  const splitter = new RegExp(`(${sources.join('|')})`, 'gi')
  const tester = new RegExp(sources.join('|'), 'i')
  const chunks = text.split(splitter)
  return (
    <>
      {chunks.map((chunk, index) =>
        chunk && tester.test(chunk) ? (
          <mark key={index} className="rounded bg-[#ffe9a8] px-0.5 text-inherit">
            {chunk}
          </mark>
        ) : (
          <span key={index}>{chunk}</span>
        )
      )}
    </>
  )
}

interface RenameTarget {
  id: string
  name: string
  note: string
}

interface FileAction {
  file: WorkspaceFile
  mode: 'modify' | 'delete'
}

const EMPTY_RESULT_PAGE: WorkspaceFilePage = { items: [], total: 0, page: 1, pageSize: 50 }

/** 类型摘要，如 "Inventor 3 · CAD 2 · 表格 1"，收起态和查询结果卡片都用它 */
function kindSummary(byKind: Record<FileKind, number>): string {
  return FILE_KINDS.filter((item) => (byKind[item] ?? 0) > 0)
    .map((item) => `${FILE_KIND_LABELS[item]} ${byKind[item] ?? 0}`)
    .join(' · ')
}

/** 只按卡片名匹配：100T 同时认 100t / 100-T / 100吨，多个词按“都要命中”处理 */
function matchesCardName(name: string, keyword: string): boolean {
  const tokens = keyword.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0)
  if (tokens.length === 0) return true
  const haystack = name.toLowerCase()
  return tokens.every((token) => searchKeywordVariants(token).some((variant) => haystack.includes(variant.toLowerCase())))
}

interface CardDetailProps {
  card: Workspace
  keyword: string
  initialKind: FileKind | ''
  onOpenFile: (file: WorkspaceFile) => void
  onFileAction: (file: WorkspaceFile, mode: 'modify' | 'delete') => void
}

/** 一张塔型卡片的详细内容，覆盖在当前界面上；点文件名直接打开原文件 */
function CardDetail({ card, keyword, initialKind, onOpenFile, onFileAction }: CardDetailProps): JSX.Element {
  const [kind, setKind] = useState<FileKind | ''>(initialKind)
  const [pageNo, setPageNo] = useState(1)
  const [data, setData] = useState<WorkspaceFilePage>(EMPTY_RESULT_PAGE)
  const [loading, setLoading] = useState(false)
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize))
  const kinds = FILE_KINDS.filter((item) => (card.byKind[item] ?? 0) > 0)

  useEffect(() => {
    setKind(initialKind)
    setPageNo(1)
  }, [initialKind, card.id])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void window.api.workspace
      .query({ workspaceId: card.id, kind: kind || undefined, page: pageNo, pageSize: 50 })
      .then((result) => {
        if (cancelled) return
        setLoading(false)
        setData(result.ok ? result.data : EMPTY_RESULT_PAGE)
      })
    return () => {
      cancelled = true
    }
  }, [card.id, kind, pageNo])

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
        <span>共 {card.fileCount} 个文件</span>
        <span className="rounded bg-[#fff8e6] px-1.5 py-0.5 text-[#8a5a00]">只读：不会改动原文件</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        <button
          type="button"
          className={`rounded border px-1.5 py-0.5 text-[11px] ${
            kind === '' ? 'border-brand text-brand' : 'border-line text-slate-500 hover:border-brand'
          }`}
          onClick={() => {
            setKind('')
            setPageNo(1)
          }}
        >
          全部 {card.fileCount}
        </button>
        {kinds.map((item) => (
          <button
            key={item}
            type="button"
            className={`rounded border px-1.5 py-0.5 text-[11px] ${
              kind === item ? 'border-brand text-brand' : 'border-line text-slate-500 hover:border-brand'
            }`}
            onClick={() => {
              setKind(kind === item ? '' : item)
              setPageNo(1)
            }}
          >
            {FILE_KIND_LABELS[item]} {card.byKind[item] ?? 0}
          </button>
        ))}
      </div>

      <div className="mt-2 max-h-[62vh] overflow-auto rounded border border-line">
        {loading && data.items.length === 0 ? (
          <div className="px-3 py-4 text-[12px] text-slate-400">读取中…</div>
        ) : data.items.length === 0 ? (
          <div className="px-3 py-4 text-[12px] text-slate-400">这个卡片里还没有这类文件。</div>
        ) : (
          data.items.map((file) => (
            <div key={file.id} className="border-b border-line/70 px-2.5 py-1.5 last:border-b-0 hover:bg-[#f7f9fb]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-[12px] text-brand hover:underline"
                  title={file.path}
                  onClick={() => onOpenFile(file)}
                >
                  <Highlight text={file.name} keyword={keyword} />
                </button>
                <div className="flex shrink-0 items-center gap-2 text-[11px]">
                  <button type="button" className="text-brand hover:underline" onClick={() => onOpenFile(file)}>
                    打开
                  </button>
                  <button type="button" className="text-brand hover:underline" onClick={() => onFileAction(file, 'modify')}>
                    修改
                  </button>
                  <button
                    type="button"
                    className="text-[#a83333] hover:underline"
                    onClick={() => onFileAction(file, 'delete')}
                  >
                    删除
                  </button>
                </div>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden text-[10px] text-slate-400">
                <span className={`whitespace-nowrap rounded px-1 py-0.5 ${KIND_BADGE[file.kind]}`}>
                  {FILE_KIND_LABELS[file.kind]}
                  {file.ext ? ` · ${file.ext.toUpperCase()}` : ''}
                </span>
                <span className="whitespace-nowrap">{formatBytes(file.sizeBytes)}</span>
                <span className="whitespace-nowrap">{formatDateTime(file.modifiedAt)}</span>
                <span className="truncate" title={file.dir}>
                  {file.dir}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="mt-2 flex shrink-0 items-center gap-2 text-[11px] text-slate-500">
        <span>
          第 {data.page} / {pages} 页 · 每页 {data.pageSize} 条 · 共 {data.total.toLocaleString()} 条
        </span>
        {data.total > data.pageSize && (
          <>
            <button type="button" className="btn h-6 px-2" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
              上一页
            </button>
            <button type="button" className="btn h-6 px-2" disabled={pageNo >= pages} onClick={() => setPageNo(pageNo + 1)}>
              下一页
            </button>
          </>
        )}
        <span className="ml-auto text-slate-400">点文件名打开；改 / 删会先提示，只跳到原文件目录</span>
      </div>
    </div>
  )
}

interface CadCardProps {
  card: Workspace
  files: WorkspaceFile[]
  loading: boolean
  busy: boolean
  dragging: boolean
  onAdd: () => void
  onRename: () => void
  onViewAll: () => void
  onOpenFile: (file: WorkspaceFile) => void
  onDragEnter: () => void
  onDragLeave: () => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
}

/** CAD 图纸页的一张塔型卡：只管这个型号登记了哪些 dwg/dxf，采购导出时按型号带出来 */
function CadCard({
  card,
  files,
  loading,
  busy,
  dragging,
  onAdd,
  onRename,
  onViewAll,
  onOpenFile,
  onDragEnter,
  onDragLeave,
  onDrop
}: CadCardProps): JSX.Element {
  const total = Math.max(card.byKind.cad ?? 0, files.length)
  return (
    <div
      className={`card flex h-[220px] w-full break-inside-avoid flex-col gap-2 p-3 transition-colors ${
        dragging ? 'border-brand bg-[#f7faff]' : ''
      }`}
      onDragEnter={(event) => {
        event.preventDefault()
        onDragEnter()
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="flex shrink-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-slate-800" title={card.name}>
          {card.name}
        </span>
        <button
          type="button"
          className="shrink-0 text-[11px] text-slate-400 hover:text-brand"
          title="修改这张卡片的名称"
          onClick={onRename}
        >
          改名
        </button>
        <span className="shrink-0 rounded bg-[#f3eefb] px-1.5 py-0.5 text-[11px] text-[#5b3aa8]">
          CAD {total}
        </span>
      </div>
      <div className="shrink-0 truncate text-[11px] text-slate-400">{card.note || '未写备注'}</div>

      <div className="min-h-0 flex-1 overflow-auto rounded border border-line bg-[#fbfcfe] p-1.5">
        {loading && files.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[11px] text-slate-400">读取中…</div>
        ) : files.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-3 text-center text-[11px] leading-5 text-slate-400">
            <span>把 dwg / dxf 拖进这张卡，或点「添加 CAD」</span>
            <span>文件会先复制到 CAD 图纸库，再登记到这里</span>
          </div>
        ) : (
          <div className="space-y-0.5">
            {files.slice(0, 4).map((file) => (
              <button
                key={file.id}
                type="button"
                className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-white"
                title={file.path}
                onClick={() => onOpenFile(file)}
              >
                <span className="shrink-0 rounded bg-[#f3eefb] px-1 py-0.5 text-[10px] text-[#5b3aa8]">
                  {file.ext ? file.ext.toUpperCase() : 'CAD'}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-slate-700">{file.name}</span>
                <span className="shrink-0 text-[10px] text-slate-400">{formatBytes(file.sizeBytes)}</span>
              </button>
            ))}
            {files.length > 4 ? (
              <div className="px-1.5 pt-1 text-[10px] text-slate-400">还有 {files.length - 4} 个，点「查看全部」</div>
            ) : null}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className="btn-primary h-7 px-2 text-[11px]" disabled={busy} onClick={onAdd}>
          添加 CAD
        </button>
        <button type="button" className="btn h-7 px-2 text-[11px]" onClick={onViewAll}>
          查看全部
        </button>
        <span className="ml-auto text-[10px] text-slate-400">
          {dragging ? '松手就入库' : files.length > 0 ? formatDateTime(files[0].modifiedAt) : ''}
        </span>
      </div>
    </div>
  )
}

export default function Workspace(): JSX.Element {
  const list = useWorkspaceStore((state) => state.list)
  const activeId = useWorkspaceStore((state) => state.activeId)
  const detail = useWorkspaceStore((state) => state.detail)
  const keyword = useWorkspaceStore((state) => state.keyword)
  const busy = useWorkspaceStore((state) => state.busy)
  const select = useWorkspaceStore((state) => state.select)
  const createWindow = useWorkspaceStore((state) => state.createWindow)
  const renameById = useWorkspaceStore((state) => state.renameById)
  const removeById = useWorkspaceStore((state) => state.removeById)
  const addPathsTo = useWorkspaceStore((state) => state.addPathsTo)
  const pickAndAdd = useWorkspaceStore((state) => state.pickAndAdd)
  const importCad = useWorkspaceStore((state) => state.importCad)
  const pickCad = useWorkspaceStore((state) => state.pickCad)
  const removeRoot = useWorkspaceStore((state) => state.removeRoot)
  const rescan = useWorkspaceStore((state) => state.rescan)
  const setKeyword = useWorkspaceStore((state) => state.setKeyword)

  const [view, setView] = useState<'query' | 'towers' | 'cad'>(() => {
    try {
      const saved = window.localStorage.getItem('workspaceView')
      return saved === 'towers' || saved === 'cad' ? saved : 'query'
    } catch {
      return 'query'
    }
  })
  const [dragCard, setDragCard] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('workspaceCollapsedCards')
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  })
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null)
  const [sourceTarget, setSourceTarget] = useState<string | null>(null)
  const [fileAction, setFileAction] = useState<FileAction | null>(null)
  const [detailTarget, setDetailTarget] = useState<{ card: Workspace; initialKind: FileKind | '' } | null>(null)
  /** CAD 图纸页：按卡片一次性取前 500 个 CAD，卡片里直接列文件 */
  const [cadFiles, setCadFiles] = useState<Record<string, WorkspaceFile[]>>({})
  const [cadLoading, setCadLoading] = useState(false)

  useEffect(() => {
    const boot = async (): Promise<void> => {
      const result = await window.api.workspace.list()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      useWorkspaceStore.setState({ list: result.data })
      const first = result.data[0]
      if (first) await select(first.id)
    }
    void boot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    window.localStorage.setItem('workspaceCollapsedCards', JSON.stringify(collapsed))
  }, [collapsed])

  useEffect(() => {
    window.localStorage.setItem('workspaceView', view)
  }, [view])

  useEffect(() => {
    if (view !== 'cad') return
    if (list.length === 0) {
      setCadFiles({})
      setCadLoading(false)
      return
    }
    let cancelled = false
    setCadLoading(true)
    void Promise.all(
      list.map(async (card) => {
        const result = await window.api.workspace.query({
          workspaceId: card.id,
          kind: 'cad',
          page: 1,
          pageSize: 500
        })
        return [card.id, result.ok ? result.data.items : []] as [string, WorkspaceFile[]]
      })
    )
      .then((entries) => {
        if (!cancelled) setCadFiles(Object.fromEntries(entries) as Record<string, WorkspaceFile[]>)
      })
      .finally(() => {
        if (!cancelled) setCadLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [view, list])

  const toggleCollapse = (id: string): void => {
    setCollapsed((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]))
  }

  const totals = useMemo(() => {
    const all = {} as Record<FileKind, number>
    for (const item of FILE_KINDS) all[item] = 0
    let total = 0
    for (const window of list) {
      for (const item of FILE_KINDS) {
        all[item] += window.byKind[item] ?? 0
        total += window.byKind[item] ?? 0
      }
    }
    return { all, total }
  }, [list])

  const matchedCards = useMemo(() => list.filter((item) => matchesCardName(item.name, keyword)), [list, keyword])
  const allCollapsed = list.length > 0 && list.every((item) => collapsed.includes(item.id))
  const cadTotal = useMemo(
    () => list.reduce((sum, card) => sum + (card.byKind.cad ?? 0), 0),
    [list]
  )

  const focusAnd = async (id: string, action: () => Promise<void>): Promise<void> => {
    await select(id)
    await action()
  }

  const handleCardDrop = async (id: string, event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    event.stopPropagation()
    setDragCard(null)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length === 0) return
    const paths = window.api.workspace.pathsFromDrop(files)
    if (paths.length === 0) {
      toastError('系统没能读出拖入项的路径，请改用“选文件夹”按钮')
      return
    }
    await addPathsTo(id, paths)
    setCollapsed((previous) => previous.filter((item) => item !== id))
    toastSuccess(`已加入 ${paths.length} 项并扫描完成`)
  }

  /** CAD 卡拖入：只收 dwg/dxf，主进程会先复制到设置里的 CAD 图纸库再登记副本 */
  const handleCadDrop = async (id: string, event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    event.stopPropagation()
    setDragCard(null)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length === 0) return
    const paths = window.api.workspace.pathsFromDrop(files)
    if (paths.length === 0) {
      toastError('系统没读出拖入文件的路径，请改用「添加 CAD」')
      return
    }
    await select(id)
    await importCad(id, paths)
  }

  const openFile = async (file: WorkspaceFile): Promise<void> => {
    const result = await window.api.workspace.open(file.id)
    if (!result.ok) toastError(result.error)
  }

  const revealFile = async (file: WorkspaceFile): Promise<void> => {
    const result = await window.api.workspace.reveal(file.id)
    if (!result.ok) toastError(result.error)
  }

  const copyPath = async (file: WorkspaceFile): Promise<void> => {
    await navigator.clipboard.writeText(file.path)
    toastSuccess('路径已复制')
  }

  const confirmFileAction = async (): Promise<void> => {
    if (!fileAction) return
    await revealFile(fileAction.file)
    setFileAction(null)
  }

  const saveRename = async (): Promise<void> => {
    if (!renameTarget) return
    const name = renameTarget.name.trim()
    if (!name) {
      toastError('卡片名称不能为空')
      return
    }
    await renameById(renameTarget.id, { name, note: renameTarget.note.trim() || null })
    setRenameTarget(null)
    toastSuccess('卡片已更新')
  }

  return (
    <PageTemplate
      variant="list"
      fill
      eyebrow="PROJECT FILES"
      title="冷却塔项目文件"
      description="按塔型卡片查项目资料与 CAD 图纸；只读索引，不会改动原文件"
      actions={
        <>
          <div className="flex items-center gap-0.5 rounded-ctl border border-line bg-surface2 p-0.5" role="group" aria-label="视图切换">
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-[12px] ${
                view === 'query' ? 'bg-brand text-white' : 'text-secondary hover:text-brand'
              }`}
              onClick={() => setView('query')}
              aria-pressed={view === 'query'}
            >
              查询界面
            </button>
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-[12px] ${
                view === 'towers' ? 'bg-brand text-white' : 'text-secondary hover:text-brand'
              }`}
              onClick={() => setView('towers')}
              aria-pressed={view === 'towers'}
            >
              塔型界面
            </button>
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-[12px] ${
                view === 'cad' ? 'bg-brand text-white' : 'text-secondary hover:text-brand'
              }`}
              onClick={() => setView('cad')}
              aria-pressed={view === 'cad'}
            >
              CAD 图纸
            </button>
          </div>
          <span className="rounded bg-surface2 px-2 py-0.5 text-[11px] text-tertiary">只读：不会改动原文件</span>
          <button type="button" className="btn-primary" onClick={() => void createWindow()}>
            新建卡片窗口
          </button>
        </>
      }
    >

      {view === 'query' ? (
        <div className="flex min-h-0 flex-1 justify-center overflow-auto px-4 py-6">
          <div className="my-auto flex w-full max-w-[720px] flex-col gap-4">
          {/* 查询界面：只有一张居中的查询窗口 */}
          <div className="card w-full max-w-[720px] px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium text-slate-800">查询窗口</span>
              <span className="text-[11px] text-slate-400">输入塔型卡片名，例如 150T、100吨</span>
              <span className="ml-auto text-[11px] text-slate-400">
                命中 {matchedCards.length} / {list.length} 张卡片
              </span>
            </div>

            <div className="relative mt-3">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
                <svg width="16" height="16" viewBox="0 0 12 12" fill="none">
                  <circle cx="5" cy="5" r="3.6" stroke="currentColor" strokeWidth="1.2" />
                  <path d="M8 8l3 3" stroke="currentColor" strokeWidth="1.2" />
                </svg>
              </span>
              <input
                className="input h-12 w-full pl-9 text-[15px]"
                placeholder="输入卡片名，例如 150T、100吨、120T 闭式"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
              {keyword && (
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1 text-[13px] text-slate-400 hover:text-slate-700"
                  onClick={() => setKeyword('')}
                >
                  ✕
                </button>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <span>只查卡片名：100T 同时认 100t / 100-T / 100吨</span>
              {keyword.trim() && (
                <span className="rounded bg-[#eef4fb] px-1.5 py-0.5 text-brand">卡片名含“{keyword.trim()}”</span>
              )}
            </div>
          </div>

          {/* 查询结果：只列卡片，不展开文件明细 */}
          <div className="w-full">
            <div className="mb-2 flex items-center gap-2 text-[11px] text-slate-400">
              <span>匹配的塔型卡片</span>
              <button type="button" className="text-brand hover:underline" onClick={() => setView('towers')}>
                去塔型界面管理 ›
              </button>
            </div>

            {matchedCards.length === 0 ? (
              <div className="card px-4 py-8 text-center text-[12px] text-slate-400">
                {list.length === 0
                  ? '还没有塔型卡片：先到“塔型界面”新建一张，把资料文件夹拖进去。'
                  : `没有叫“${keyword.trim()}”的卡片。换个写法，或到塔型界面新建一张。`}
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {matchedCards.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    className="card flex flex-col gap-1.5 px-4 py-3 text-left hover:border-brand"
                    onClick={() => setDetailTarget({ card, initialKind: '' })}
                    title={`查看 ${card.name} 的详细内容`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-slate-800">
                        <Highlight text={card.name} keyword={keyword} />
                      </span>
                      <span className="shrink-0 rounded bg-[#f1f3f5] px-1.5 py-0.5 text-[11px] text-slate-500">
                        {card.fileCount} 个文件
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-slate-400">{kindSummary(card.byKind) || '还没有文件'}</div>
                    <div className="flex items-center text-[11px] text-slate-400">
                      <span className="min-w-0 flex-1 truncate">{card.note || '未写备注'}</span>
                      <span className="ml-2 shrink-0 text-brand">查看详细内容 ›</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
          </div>
        </div>
      ) : view === 'towers' ? (
        <>
          {/* 塔型界面：建卡、拖文件、按类型拆小卡片 */}
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-[13px] font-medium text-slate-800">塔型卡片</span>
            <span className="text-[11px] text-slate-400">
              共 {list.length} 个卡片 · {totals.total.toLocaleString()} 个文件，把文件拖进卡片就会自动分类
            </span>
            <button
              type="button"
              className="btn ml-auto h-6 px-2 text-[11px]"
              disabled={list.length === 0}
              onClick={() => {
                if (allCollapsed) {
                  setCollapsed([])
                } else {
                  setCollapsed(list.map((item) => item.id))
                }
              }}
            >
              {allCollapsed ? '全部展开' : '全部收起'}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            <div className="columns-2 gap-3 xl:columns-3">
              {list.map((card) => (
                <WindowCard
                  key={card.id}
                  card={card}
                  active={card.id === activeId}
                  collapsed={collapsed.includes(card.id)}
                  onToggle={() => toggleCollapse(card.id)}
                  dragging={dragCard === card.id}
                  busy={busy}
                  onSelect={() => void select(card.id)}
                  onRename={() => setRenameTarget({ id: card.id, name: card.name, note: card.note ?? '' })}
                  onDelete={() => {
                    void (async () => {
                      const ok = await askConfirm({
                        title: '删除卡片',
                        description: `删除卡片「${card.name}」？只删登记记录，G 盘文件不动。`,
                        confirmLabel: '删除'
                      })
                      if (!ok) return
                      void removeById(card.id)
                    })()
                  }}
                  onOpenSources={() => {
                    setSourceTarget(card.id)
                    if (card.id !== activeId) void select(card.id)
                  }}
                  onPickFolder={() => void focusAnd(card.id, () => pickAndAdd('directory'))}
                  onPickFile={() => void focusAnd(card.id, () => pickAndAdd('file'))}
                  onRescan={() => void focusAnd(card.id, () => rescan())}
                  onDragEnter={() => setDragCard(card.id)}
                  onDragLeave={() => setDragCard((current) => (current === card.id ? null : current))}
                  onDrop={(event) => void handleCardDrop(card.id, event)}
                  onKindClick={(next) => setDetailTarget({ card, initialKind: next })}
                />
              ))}

              <button
                type="button"
                className="card mb-3 flex h-[320px] w-full break-inside-avoid flex-col items-center justify-center gap-2 border-dashed text-slate-400 hover:border-brand hover:text-brand"
                onClick={() => void createWindow()}
              >
                <span className="text-[26px] leading-none">＋</span>
                <span className="text-[12px]">新建卡片窗口</span>
                <span className="text-[11px]">一个卡片放一个型号的资料</span>
              </button>
            </div>

            {list.length === 0 && (
              <div className="mt-3">
                <EmptyState
                  title="还没有卡片"
                  description="点“新建卡片窗口”建一张，或者直接把 G 盘上的资料文件夹拖进卡片里。软件只登记路径并分类，不改动原文件。"
                />
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* CAD 图纸界面：按塔型卡片登记 dwg/dxf，采购保存时按型号自动带出来 */}
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="text-[13px] font-medium text-slate-800">CAD 图纸</span>
            <span className="text-[11px] text-slate-400">
              共 {list.length} 个塔型 · {cadTotal.toLocaleString()} 个 CAD；新建采购单保存时，会按塔型把这里的 CAD 调出来让你选
            </span>
            <span className="ml-auto rounded bg-[#f1f3f5] px-2 py-0.5 text-[11px] text-slate-500">
              只登记路径：导出时复制，不改原文件
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((card) => (
                <CadCard
                  key={card.id}
                  card={card}
                  files={cadFiles[card.id] ?? []}
                  loading={cadLoading}
                  busy={busy}
                  dragging={dragCard === card.id}
                  onAdd={() =>
                    void focusAnd(card.id, async () => {
                      await pickCad(card.id)
                    })
                  }
                  onRename={() => setRenameTarget({ id: card.id, name: card.name, note: card.note ?? '' })}
                  onViewAll={() => setDetailTarget({ card, initialKind: 'cad' })}
                  onOpenFile={(file) => void openFile(file)}
                  onDragEnter={() => setDragCard(card.id)}
                  onDragLeave={() => setDragCard((current) => (current === card.id ? null : current))}
                  onDrop={(event) => void handleCadDrop(card.id, event)}
                />
              ))}

              <button
                type="button"
                className="card flex h-[220px] w-full flex-col items-center justify-center gap-2 border-dashed text-slate-400 hover:border-brand hover:text-brand"
                onClick={() => void createWindow()}
              >
                <span className="text-[26px] leading-none">＋</span>
                <span className="text-[12px]">新建塔型卡片</span>
                <span className="text-[11px]">一个卡片放一个型号的 CAD</span>
              </button>
            </div>

            {list.length === 0 && (
              <div className="mt-3">
                <EmptyState
                  title="还没有塔型卡片"
                  description="先建一张塔型卡片，把每个型号的 dwg/dxf 加进去；采购单保存时会按塔型自动弹出来让你选。"
                />
              </div>
            )}
          </div>
        </>
      )}


      {/* 改名 */}
      <Modal
        open={renameTarget !== null}
        title="卡片信息"
        width={460}
        onClose={() => setRenameTarget(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRenameTarget(null)}>
              取消
            </button>
            <button type="button" className="btn-primary" onClick={() => void saveRename()}>
              保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <div className="label mb-1">卡片名称</div>
            <input
              className="input"
              value={renameTarget?.name ?? ''}
              onChange={(event) =>
                setRenameTarget((current) => (current ? { ...current, name: event.target.value } : current))
              }
              placeholder="如：100T 闭式塔"
            />
          </div>
          <div>
            <div className="label mb-1">备注</div>
            <textarea
              className="input h-20 resize-none"
              value={renameTarget?.note ?? ''}
              onChange={(event) =>
                setRenameTarget((current) => (current ? { ...current, note: event.target.value } : current))
              }
              placeholder="如：2026 年出口项目，含图纸和配置单"
            />
          </div>
        </div>
      </Modal>

      {/* 来源管理 */}
      <Modal
        open={sourceTarget !== null}
        title="卡片里的文件来源"
        width={520}
        onClose={() => setSourceTarget(null)}
        footer={
          <button type="button" className="btn" onClick={() => setSourceTarget(null)}>
            关闭
          </button>
        }
      >
        <div className="space-y-2">
          <div className="text-[12px] text-slate-400">
            这些是登记进来的原始路径，文件本身还在原位置。移除只影响卡片统计，不删文件。
          </div>
          <div className="space-y-1">
            {(activeId === sourceTarget ? detail?.roots ?? [] : []).map((root) => (
              <div key={root.id} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                <span className="text-[11px] text-slate-400">{root.isDir ? '文件夹' : '文件'}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-slate-600" title={root.path}>
                  {root.path}
                </span>
                <button
                  type="button"
                  className="text-[11px] text-[#a83333] hover:underline"
                  onClick={() => void removeRoot(root.path)}
                >
                  移除
                </button>
              </div>
            ))}
            {(activeId === sourceTarget ? detail?.roots.length ?? 0 : 0) === 0 && (
              <div className="text-[12px] text-slate-400">这个卡片还没有添加来源。</div>
            )}
          </div>
        </div>
      </Modal>

      {/* 卡片详细内容：覆盖在当前界面上 */}
      <Modal
        open={detailTarget !== null}
        title={detailTarget ? `${detailTarget.card.name} · 卡片详细内容` : '卡片详细内容'}
        width={960}
        onClose={() => setDetailTarget(null)}
      >
        {detailTarget && (
          <CardDetail
            card={detailTarget.card}
            keyword={keyword}
            initialKind={detailTarget.initialKind}
            onOpenFile={(file) => void openFile(file)}
            onFileAction={(file, mode) => setFileAction({ file, mode })}
          />
        )}
      </Modal>

      {/* 修改 / 删除：只读，确认后跳原目录 */}
      <Modal
        open={fileAction !== null}
        title={fileAction?.mode === 'delete' ? '确认删除这个文件？' : '确认修改这个文件？'}
        width={470}
        onClose={() => setFileAction(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setFileAction(null)}>
              取消
            </button>
            <button type="button" className="btn-primary" onClick={() => void confirmFileAction()}>
              打开原文件目录
            </button>
          </>
        }
      >
        <div className="space-y-2 text-[12px] leading-relaxed text-slate-600">
          <div className="rounded bg-[#fff8e6] px-2 py-1.5 text-[#8a5a00]">
            本平台对原文件只读：不会替你改内容、改名或删除，也不会改动库里的记录文件本身。
          </div>
          <div className="flex items-start gap-2 rounded border border-line px-2 py-1.5">
            <span className="min-w-0 flex-1 break-all text-slate-500">{fileAction?.file.path}</span>
            <button
              type="button"
              className="shrink-0 text-[11px] text-brand hover:underline"
              onClick={() => {
                if (fileAction) void copyPath(fileAction.file)
              }}
            >
              复制路径
            </button>
          </div>
          <div>
            {fileAction?.mode === 'delete'
              ? '确认后帮你打开这个文件所在的目录，请在资源管理器里自行删除。'
              : '确认后帮你打开这个文件所在的目录，请在资源管理器里用对应软件修改。'}
          </div>
        </div>
      </Modal>
    </PageTemplate>
  )
}

interface WindowCardProps {
  card: Workspace
  active: boolean
  collapsed: boolean
  onToggle: () => void
  dragging: boolean
  busy: boolean
  onSelect: () => void
  onRename: () => void
  onDelete: () => void
  onOpenSources: () => void
  onPickFolder: () => void
  onPickFile: () => void
  onRescan: () => void
  onDragEnter: () => void
  onDragLeave: () => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
  onKindClick: (kind: FileKind | '') => void
}

function WindowCard({
  card,
  active,
  collapsed,
  onToggle,
  dragging,
  busy,
  onSelect,
  onRename,
  onDelete,
  onOpenSources,
  onPickFolder,
  onPickFile,
  onRescan,
  onDragEnter,
  onDragLeave,
  onDrop,
  onKindClick
}: WindowCardProps): JSX.Element {
  const kinds = FILE_KINDS.filter((item) => (card.byKind[item] ?? 0) > 0)

  return (
    <div
      className={`card group mb-3 flex w-full break-inside-avoid flex-col overflow-hidden transition-[height,border-color,background-color] duration-200 ease-out ${
        dragging ? 'border-brand bg-[#f5f9fe]' : active ? 'border-brand' : ''
      }`}
      style={{ height: collapsed ? 44 : 320 }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          onDragEnter()
        }
      }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
        <button
          type="button"
          className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-[12px] text-slate-400 hover:bg-slate-100 hover:text-brand"
          onClick={onToggle}
          title={collapsed ? '展开这张卡片' : '收起这张卡片'}
          aria-expanded={!collapsed}
          data-card-toggle="1"
        >
          <span className={`inline-block transition-transform duration-200 ${collapsed ? '-rotate-90' : 'rotate-0'}`}>
            ▾
          </span>
        </button>
        <button
          type="button"
          className="min-w-0 shrink-0 max-w-[150px] truncate text-left text-[13px] font-medium text-slate-800"
          onClick={onSelect}
          title={card.name}
        >
          {card.name}
        </button>
        {collapsed && (
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left text-[11px] text-slate-400"
            onClick={onToggle}
            title="展开查看类型"
          >
            {kinds.length === 0
              ? '空卡片'
              : kinds.map((item) => `${FILE_KIND_LABELS[item]} ${card.byKind[item] ?? 0}`).join(' · ')}
          </button>
        )}
        {!collapsed && <span className="min-w-0 flex-1" />}
        <span className="shrink-0 rounded bg-[#f1f3f5] px-1.5 py-0.5 text-[11px] text-slate-500">{card.fileCount}</span>
        <button
          type="button"
          className="shrink-0 px-0.5 text-[11px] text-slate-400 opacity-0 transition-opacity hover:text-brand group-hover:opacity-100"
          onClick={onRename}
          title="重命名"
        >
          ✎
        </button>
        <button
          type="button"
          className="shrink-0 px-0.5 text-[11px] text-slate-400 opacity-0 transition-opacity hover:text-[#a83333] group-hover:opacity-100"
          onClick={onDelete}
          title="删除卡片"
        >
          ✕
        </button>
      </div>

      {!collapsed && (
        <>
          <div className="px-2.5 pt-2">
            <div
              className={`rounded border border-dashed px-2 py-1.5 text-center text-[11px] ${
                dragging ? 'border-brand text-brand' : 'border-line text-slate-400'
              }`}
            >
              {dragging ? '松手就扫描' : '拖文件或文件夹到这里'}
            </div>
            <div className="mt-1.5 flex items-center gap-1 text-[11px]">
              <button type="button" className="btn h-6 flex-1 px-1 text-[11px]" disabled={busy} onClick={onPickFolder}>
                选文件夹
              </button>
              <button type="button" className="btn h-6 flex-1 px-1 text-[11px]" disabled={busy} onClick={onPickFile}>
                选文件
              </button>
              <button type="button" className="btn h-6 px-1.5 text-[11px]" disabled={busy} onClick={onRescan} title="重新扫描">
                重扫
              </button>
              <button type="button" className="btn h-6 px-1.5 text-[11px]" onClick={onOpenSources} title="文件来源">
                来源
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto px-2.5 py-2">
            {card.fileCount === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-[11px] leading-relaxed text-slate-400">
                还没有文件。
                <br />
                拖一个型号的资料文件夹进来，自动分好类型。
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  className="rounded border border-line px-1.5 py-1.5 text-left hover:border-brand"
                  onClick={() => onKindClick('')}
                >
                  <div className="text-[11px] text-slate-400">全部文件</div>
                  <div className="text-[15px] font-semibold text-slate-700">{card.fileCount}</div>
                </button>
                {kinds.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className="rounded border border-line px-1.5 py-1.5 text-left hover:border-brand"
                    onClick={() => onKindClick(item)}
                  >
                    <div className="flex items-center gap-1">
                      <span className={`rounded px-1 py-0.5 text-[10px] ${KIND_BADGE[item]}`}>{FILE_KIND_LABELS[item]}</span>
                    </div>
                    <div className="mt-0.5 text-[15px] font-semibold text-slate-700">{card.byKind[item] ?? 0}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-line px-2.5 py-1 text-[11px] text-slate-400">
            <span className="truncate">{card.note || '未写备注'}</span>
            <span className="ml-auto shrink-0">只读</span>
          </div>
        </>
      )}
    </div>
  )
}
