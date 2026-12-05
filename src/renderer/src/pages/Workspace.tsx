import { useEffect, useMemo, useState } from 'react'
import { FILE_KIND_LABELS, FILE_KINDS, searchKeywordVariants } from '../../../shared/constants'
import type { FileKind, Workspace, WorkspaceFile } from '../../../shared/types'
import EmptyState from '../components/EmptyState'
import Modal from '../components/Modal'
import { useWorkspaceStore } from '../store/workspaceStore'
import { toastError, toastSuccess } from '../store/toastStore'
import { formatBytes, formatDateTime } from '../utils/format'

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

export default function Workspace(): JSX.Element {
  const list = useWorkspaceStore((state) => state.list)
  const activeId = useWorkspaceStore((state) => state.activeId)
  const detail = useWorkspaceStore((state) => state.detail)
  const keyword = useWorkspaceStore((state) => state.keyword)
  const kind = useWorkspaceStore((state) => state.kind)
  const allWindows = useWorkspaceStore((state) => state.allWindows)
  const page = useWorkspaceStore((state) => state.page)
  const loading = useWorkspaceStore((state) => state.loading)
  const busy = useWorkspaceStore((state) => state.busy)
  const select = useWorkspaceStore((state) => state.select)
  const createWindow = useWorkspaceStore((state) => state.createWindow)
  const renameById = useWorkspaceStore((state) => state.renameById)
  const removeById = useWorkspaceStore((state) => state.removeById)
  const addPathsTo = useWorkspaceStore((state) => state.addPathsTo)
  const pickAndAdd = useWorkspaceStore((state) => state.pickAndAdd)
  const removeRoot = useWorkspaceStore((state) => state.removeRoot)
  const rescan = useWorkspaceStore((state) => state.rescan)
  const setKeyword = useWorkspaceStore((state) => state.setKeyword)
  const setKind = useWorkspaceStore((state) => state.setKind)
  const setAllWindows = useWorkspaceStore((state) => state.setAllWindows)
  const setPage = useWorkspaceStore((state) => state.setPage)
  const loadPage = useWorkspaceStore((state) => state.loadPage)

  const [dragCard, setDragCard] = useState<string | null>(null)
  const [detailCollapsed, setDetailCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('workspaceDetailCollapsed') === '1'
    } catch {
      return false
    }
  })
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
    const timer = window.setTimeout(() => {
      void loadPage()
    }, 260)
    return () => window.clearTimeout(timer)
  }, [keyword, kind, allWindows, activeId, loadPage])

  useEffect(() => {
    window.localStorage.setItem('workspaceCollapsedCards', JSON.stringify(collapsed))
  }, [collapsed])

  useEffect(() => {
    window.localStorage.setItem('workspaceDetailCollapsed', detailCollapsed ? '1' : '0')
  }, [detailCollapsed])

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

  const activeWindow = useMemo(() => list.find((item) => item.id === activeId) ?? null, [list, activeId])
  const allCollapsed = list.length > 0 && list.every((item) => collapsed.includes(item.id))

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

  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize))
  const hasQuery = keyword.trim().length > 0 || kind !== ''

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-[15px] font-semibold text-slate-800">冷却塔项目文件</h1>
        <span className="text-[11px] text-slate-400">可以查询不同型号的冷却塔的所有文件</span>
        <span className="ml-auto rounded bg-[#f1f3f5] px-2 py-0.5 text-[11px] text-slate-500">
          只读：不会改动原文件
        </span>
        <button type="button" className="btn-primary" onClick={() => void createWindow()}>
          新建卡片窗口
        </button>
      </div>

      {/* 第一个界面窗口：大查询窗口 */}
      <div
        className={`card flex flex-col overflow-hidden px-4 py-3 ${
          detailCollapsed ? 'shrink-0' : 'min-h-[300px] flex-[1.7]'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-slate-800">查询窗口</span>
          <span className="text-[11px] text-slate-400">输入型号或文件名，从所有卡片里找出对应的文件</span>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              className={`rounded border px-2 py-1 text-[12px] ${
                allWindows ? 'border-line text-slate-600 hover:border-brand' : 'border-brand bg-[#eef4fb] text-brand'
              }`}
              disabled={!activeWindow}
              onClick={() => setAllWindows(false)}
            >
              当前卡片{activeWindow ? `：${activeWindow.name}` : ''}
            </button>
            <button
              type="button"
              className={`rounded border px-2 py-1 text-[12px] ${
                allWindows ? 'border-brand bg-[#eef4fb] text-brand' : 'border-line text-slate-600 hover:border-brand'
              }`}
              onClick={() => setAllWindows(true)}
            >
              全部卡片
            </button>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
              <svg width="16" height="16" viewBox="0 0 12 12" fill="none">
                <circle cx="5" cy="5" r="3.6" stroke="currentColor" strokeWidth="1.2" />
                <path d="M8 8l3 3" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </span>
            <input
              className="input h-11 w-full pl-9 text-[14px]"
              placeholder="输入型号检索，例如 100T、100吨、塔体总装"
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
          <span className="shrink-0 text-[12px] text-slate-400">
            {loading ? '检索中…' : hasQuery ? `命中 ${page.total.toLocaleString()} 个文件` : `共 ${page.total.toLocaleString()} 个文件`}
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          <span>100T 同时认 100t / 100-T / 100吨</span>
          {kind !== '' && (
            <button
              type="button"
              className="rounded bg-[#eef4fb] px-1.5 py-0.5 text-brand"
              onClick={() => setKind('')}
            >
              类型：{FILE_KIND_LABELS[kind]} ✕
            </button>
          )}
          {!allWindows && activeWindow && (
            <span className="rounded bg-[#f1f3f5] px-1.5 py-0.5">范围：{activeWindow.name}</span>
          )}
          {allWindows && <span className="rounded bg-[#f1f3f5] px-1.5 py-0.5">范围：全部 {list.length} 个卡片</span>}
        </div>

        {detailCollapsed ? (
          <button
            type="button"
            className="mt-2 flex shrink-0 items-center gap-2 rounded border border-dashed border-line px-2 py-1.5 text-[11px] text-slate-500 hover:border-brand hover:text-brand"
            onClick={() => setDetailCollapsed(false)}
            title="展开文件明细"
            data-detail-toggle="expand"
          >
            <span>文件明细已收起</span>
            <span className="rounded bg-[#f1f3f5] px-1.5 py-0.5 text-slate-500">
              {page.total.toLocaleString()} 个文件
            </span>
            {kind !== '' && <span>类型：{FILE_KIND_LABELS[kind]}</span>}
            <span className="ml-auto">展开 ▸</span>
          </button>
        ) : (
          <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-line">
            <div className="flex shrink-0 items-center gap-2 border-b border-line bg-[#fafbfc] px-2 py-1 text-[11px] text-slate-500">
              <span className="font-medium text-slate-700">文件明细</span>
              <span>{page.total.toLocaleString()} 个文件</span>
              {kind !== '' && <span>类型：{FILE_KIND_LABELS[kind]}</span>}
              {!allWindows && activeWindow && <span className="truncate">范围：{activeWindow.name}</span>}
              <button
                type="button"
                className="ml-auto rounded px-1 text-[11px] text-slate-500 hover:text-brand"
                onClick={() => setDetailCollapsed(true)}
                title="收起文件明细"
                aria-expanded="true"
                data-detail-toggle="collapse"
              >
                收起 ▾
              </button>
            </div>

            {page.total > 0 ? (
              <>
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr>
                        <th className="th">文件名</th>
                        <th className="th w-[128px]">类型</th>
                        <th className="th w-[150px]">所在卡片</th>
                        <th className="th w-[86px]">大小</th>
                        <th className="th w-[146px]">修改时间</th>
                        <th className="th w-[176px]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((file) => (
                        <tr key={`${file.workspaceId}-${file.id}`} className="even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                          <td className="td">
                            <button
                              type="button"
                              className="block max-w-[420px] truncate text-left text-brand hover:underline"
                              title={file.path}
                              onClick={() => void openFile(file)}
                            >
                              <Highlight text={file.name} keyword={keyword} />
                            </button>
                          </td>
                          <td className="td">
                            <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] ${KIND_BADGE[file.kind]}`}>
                              {FILE_KIND_LABELS[file.kind]}
                              {file.ext ? ` · ${file.ext.toUpperCase()}` : ''}
                            </span>
                          </td>
                          <td className="td text-slate-500">
                            <span className="block max-w-[140px] truncate">{file.workspaceName}</span>
                          </td>
                          <td className="td text-slate-500">{formatBytes(file.sizeBytes)}</td>
                          <td className="td whitespace-nowrap text-slate-500">{formatDateTime(file.modifiedAt)}</td>
                          <td className="td">
                            <div className="flex items-center gap-2 whitespace-nowrap text-[12px]">
                              <button type="button" className="text-brand hover:underline" onClick={() => void openFile(file)}>
                                打开
                              </button>
                              <button
                                type="button"
                                className="text-brand hover:underline"
                                onClick={() => setFileAction({ file, mode: 'modify' })}
                              >
                                修改
                              </button>
                              <button
                                type="button"
                                className="text-[#a83333] hover:underline"
                                onClick={() => setFileAction({ file, mode: 'delete' })}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex shrink-0 items-center gap-2 border-t border-line px-2 py-1 text-[12px] text-slate-500">
                  <span>
                    第 {page.page} / {totalPages} 页
                  </span>
                  <button type="button" className="btn h-6" disabled={page.page <= 1} onClick={() => setPage(page.page - 1)}>
                    上一页
                  </button>
                  <button
                    type="button"
                    className="btn h-6"
                    disabled={page.page >= totalPages}
                    onClick={() => setPage(page.page + 1)}
                  >
                    下一页
                  </button>
                  <span className="ml-auto text-[11px] text-slate-400">
                    每页 {page.pageSize} 条 · 共 {page.total.toLocaleString()} 条
                  </span>
                </div>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center px-3 text-center text-[12px] text-slate-400">
                {hasQuery
                  ? '没有匹配的文件，换个写法（如 100t、100吨）或切到“全部卡片”再试'
                  : '这里还没有文件：把资料文件夹拖进下面的卡片，或在卡片里点“选文件夹”。'}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 第二个界面窗口：等分的卡片窗口 */}
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-[13px] font-medium text-slate-800">项目卡片</span>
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
                if (!window.confirm(`删除卡片「${card.name}」？只删登记记录，G 盘文件不动。`)) return
                void removeById(card.id)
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
              onKindClick={(next) => {
                setKeyword('')
                setKind(next)
                setAllWindows(false)
                void select(card.id)
              }}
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
    </div>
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
