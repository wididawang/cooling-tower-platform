import { useEffect, useMemo, useState } from 'react'
import { FILE_KIND_LABELS, FILE_KINDS, searchKeywordVariants } from '../../../shared/constants'
import type { FileKind, WorkspaceFile } from '../../../shared/types'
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

function baseName(target: string): string {
  const parts = target.split(/[\\/]/)
  return parts[parts.length - 1] || target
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
  const rename = useWorkspaceStore((state) => state.rename)
  const removeWindow = useWorkspaceStore((state) => state.removeWindow)
  const addPaths = useWorkspaceStore((state) => state.addPaths)
  const pickAndAdd = useWorkspaceStore((state) => state.pickAndAdd)
  const removeRoot = useWorkspaceStore((state) => state.removeRoot)
  const rescan = useWorkspaceStore((state) => state.rescan)
  const setKeyword = useWorkspaceStore((state) => state.setKeyword)
  const setKind = useWorkspaceStore((state) => state.setKind)
  const setAllWindows = useWorkspaceStore((state) => state.setAllWindows)
  const setPage = useWorkspaceStore((state) => state.setPage)
  const loadPage = useWorkspaceStore((state) => state.loadPage)

  const [dragging, setDragging] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [noteDraft, setNoteDraft] = useState('')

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

  const counts = useMemo(() => {
    if (!allWindows) return detail?.workspace.byKind ?? null
    const total = {} as Record<FileKind, number>
    for (const item of FILE_KINDS) total[item] = 0
    for (const window of list) {
      for (const item of FILE_KINDS) total[item] += window.byKind[item] ?? 0
    }
    return total
  }, [allWindows, detail, list])

  const scopeTotal = useMemo(() => {
    if (!counts) return 0
    return FILE_KINDS.reduce((sum, item) => sum + counts[item], 0)
  }, [counts])

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>): Promise<void> => {
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length === 0) return
    const paths = window.api.workspace.pathsFromDrop(files)
    if (paths.length === 0) {
      toastError('系统没能读出拖入项的路径，请改用“选文件夹”按钮')
      return
    }
    await addPaths(paths)
    toastSuccess(`已添加 ${paths.length} 项，并扫描完成`)
  }

  const openRenameModal = (): void => {
    if (!detail) return
    setNameDraft(detail.workspace.name)
    setNoteDraft(detail.workspace.note ?? '')
    setRenameOpen(true)
  }

  const saveRename = async (): Promise<void> => {
    const name = nameDraft.trim()
    if (!name) {
      toastError('窗口名称不能为空')
      return
    }
    await rename({ name, note: noteDraft.trim() === '' ? null : noteDraft.trim() })
    setRenameOpen(false)
    toastSuccess('窗口已更新')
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

  const confirmRemoveWindow = (): void => {
    if (!detail) return
    if (!window.confirm(`删除窗口「${detail.workspace.name}」？只删登记记录，G 盘文件不动。`)) return
    void removeWindow()
  }

  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize))
  const showKindList = counts !== null

  return (
    <div
      className="relative flex h-full min-h-0 flex-col gap-3"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return
        setDragging(false)
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-[15px] font-semibold text-slate-800">冷却塔项目文件</h1>
        <span className="text-[11px] text-slate-400">可以查询不同型号的冷却塔的所有文件</span>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn" disabled={busy} onClick={() => void pickAndAdd('directory')}>
            添加文件夹
          </button>
          <button type="button" className="btn-primary" onClick={() => void createWindow()}>
            新建窗口
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {list.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`flex shrink-0 items-center gap-2 rounded-md border px-3 py-1.5 text-[12px] ${
              item.id === activeId
                ? 'border-brand bg-[#eef4fb] text-brand'
                : 'border-line text-slate-600 hover:border-brand'
            }`}
            onClick={() => void select(item.id)}
          >
            <span className="max-w-[180px] truncate">{item.name}</span>
            <span className={`rounded px-1 text-[11px] ${item.id === activeId ? 'bg-white/70 text-brand' : 'bg-[#f1f3f5] text-slate-500'}`}>
              {item.fileCount}
            </span>
          </button>
        ))}
        {list.length === 0 && <span className="text-[12px] text-slate-400">还没有窗口，先点“新建窗口”</span>}
      </div>

      {!detail ? (
        <div className="card min-h-0 flex-1">
          <EmptyState
            title="新建一个窗口，把文件拖进来"
            description="一个窗口放一个型号或一个订单的资料。把 G 盘上的文件夹、Inventor 零件、CAD 图纸、Excel 直接拖进这里，软件只登记路径并分类，不会复制或改动原有文件。"
            action={
              <div className="flex gap-2">
                <button type="button" className="btn-primary" onClick={() => void createWindow()}>
                  新建窗口
                </button>
                <button type="button" className="btn" onClick={() => void pickAndAdd('directory')}>
                  选文件夹
                </button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="card flex w-[268px] shrink-0 flex-col overflow-hidden">
            <div className="border-b border-line px-3 py-2">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800" title={detail.workspace.name}>
                  {detail.workspace.name}
                </span>
                <button type="button" className="text-[11px] text-brand hover:underline" onClick={openRenameModal}>
                  重命名
                </button>
                <button type="button" className="text-[11px] text-slate-400 hover:text-[#a83333]" onClick={confirmRemoveWindow}>
                  删除
                </button>
              </div>
              {detail.workspace.note && (
                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{detail.workspace.note}</div>
              )}
            </div>

            <div className="px-3 py-2">
              <div
                className={`rounded-md border border-dashed px-2 py-3 text-center text-[12px] ${
                  dragging ? 'border-brand bg-[#eef4fb] text-brand' : 'border-line text-slate-400'
                }`}
              >
                {dragging ? '松手就加进来' : '把文件或文件夹拖到这里'}
                <div className="mt-1 text-[11px]">只登记路径，文件仍在原位置</div>
              </div>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn h-7 flex-1" disabled={busy} onClick={() => void pickAndAdd('directory')}>
                  选文件夹
                </button>
                <button type="button" className="btn h-7 flex-1" disabled={busy} onClick={() => void pickAndAdd('file')}>
                  选文件
                </button>
              </div>
              <button
                type="button"
                className="btn mt-2 h-7 w-full"
                disabled={busy || detail.roots.length === 0}
                onClick={() => void rescan()}
              >
                {busy ? '处理中…' : '重新扫描'}
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto border-t border-line px-2 py-2">
              <div className="mb-1 px-1 text-[11px] text-slate-400">已添加的位置（{detail.roots.length}）</div>
              {detail.roots.length === 0 ? (
                <div className="px-1 text-[12px] leading-relaxed text-slate-400">还没有文件，拖进来或选个文件夹。</div>
              ) : (
                detail.roots.map((root) => (
                  <div key={root.id} className="group flex items-center gap-1 rounded px-1 py-1 hover:bg-slate-50">
                    <span className="w-3 shrink-0 text-[10px] text-slate-400">{root.isDir ? '▣' : '▤'}</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-slate-600" title={root.path}>
                      {baseName(root.path)}
                    </span>
                    <button
                      type="button"
                      className="shrink-0 text-[11px] text-slate-400 opacity-0 hover:text-[#a83333] group-hover:opacity-100"
                      onClick={() => void removeRoot(root.path)}
                    >
                      移除
                    </button>
                  </div>
                ))
              )}

              {showKindList && (
                <>
                  <div className="mt-3 mb-1 px-1 text-[11px] text-slate-400">按类型拆分</div>
                  <button
                    type="button"
                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-[12px] ${
                      kind === '' ? 'bg-[#eef4fb] text-brand' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                    onClick={() => setKind('')}
                  >
                    <span>全部文件</span>
                    <span className="text-[11px] text-slate-400">{scopeTotal.toLocaleString()}</span>
                  </button>
                  {FILE_KINDS.filter((item) => (counts?.[item] ?? 0) > 0).map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-[12px] ${
                        kind === item ? 'bg-[#eef4fb] text-brand' : 'text-slate-600 hover:bg-slate-50'
                      }`}
                      onClick={() => setKind(item)}
                    >
                      <span className="flex items-center gap-1.5">
                        <span className={`rounded px-1 py-0.5 text-[10px] ${KIND_BADGE[item]}`}>{FILE_KIND_LABELS[item]}</span>
                        {item === 'inventor' && <span className="text-[10px] text-slate-400">ipt/iam/idw</span>}
                        {item === 'cad' && <span className="text-[10px] text-slate-400">dwg/dxf</span>}
                        {item === 'sheet' && <span className="text-[10px] text-slate-400">xlsx/xls/csv</span>}
                      </span>
                      <span className="text-[11px] text-slate-400">{counts?.[item] ?? 0}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>

          <div className="card flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
              <div className="relative">
                <input
                  className="input w-[280px] pl-7"
                  placeholder="搜型号 / 文件名，如 100T"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                    <circle cx="5" cy="5" r="3.6" stroke="currentColor" strokeWidth="1.2" />
                    <path d="M8 8l3 3" stroke="currentColor" strokeWidth="1.2" />
                  </svg>
                </span>
                {keyword && (
                  <button
                    type="button"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[12px] text-slate-400 hover:text-slate-700"
                    onClick={() => setKeyword('')}
                  >
                    ✕
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-400">100T 同时认 100t / 100-T / 100吨</span>
              <label className="ml-auto flex cursor-pointer items-center gap-1 text-[12px] text-slate-500">
                <input
                  type="checkbox"
                  checked={allWindows}
                  onChange={(event) => setAllWindows(event.target.checked)}
                />
                搜全部窗口
              </label>
              <span className="text-[12px] text-slate-400">
                {loading ? '检索中…' : `命中 ${page.total.toLocaleString()} 个文件`}
              </span>
            </div>

            {page.items.length === 0 ? (
              <EmptyState
                title={keyword ? `窗口里没有和「${keyword}」相关的文件` : '这个窗口还没有文件'}
                description={
                  keyword
                    ? '换个型号写法（如 100t、100吨），或勾上“搜全部窗口”再到别的窗口里找。'
                    : '把冷却塔的资料文件夹拖进左侧，或点“选文件夹”，软件会自动按 Inventor / CAD / 表格分类。'
                }
              />
            ) : (
              <>
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr>
                        <th className="th">文件名</th>
                        <th className="th w-[104px]">类型</th>
                        {allWindows && <th className="th w-[140px]">窗口</th>}
                        <th className="th w-[88px]">大小</th>
                        <th className="th w-[126px]">修改时间</th>
                        <th className="th">所在目录</th>
                        <th className="th w-[128px]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((file) => (
                        <tr key={`${file.workspaceId}-${file.id}`} className="even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                          <td className="td">
                            <button
                              type="button"
                              className="block max-w-[300px] truncate text-left text-brand hover:underline"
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
                          {allWindows && (
                            <td className="td">
                              <span className="block max-w-[130px] truncate text-slate-500" title={file.workspaceName}>
                                {file.workspaceName}
                              </span>
                            </td>
                          )}
                          <td className="td text-slate-500">{formatBytes(file.sizeBytes)}</td>
                          <td className="td text-slate-500">{formatDateTime(file.modifiedAt)}</td>
                          <td className="td">
                            <span className="block max-w-[220px] truncate text-slate-400" title={file.dir}>
                              {baseName(file.dir) || file.dir}                            </span>
                          </td>
                          <td className="td">
                            <div className="flex items-center gap-2 whitespace-nowrap text-[12px]">
                              <button type="button" className="text-brand hover:underline" onClick={() => void revealFile(file)}>
                                定位
                              </button>
                              <button type="button" className="text-brand hover:underline" onClick={() => void copyPath(file)}>
                                复制路径
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-[12px] text-slate-500">
                  <span>
                    第 {page.page} / {totalPages} 页
                  </span>
                  <button type="button" className="btn h-7" disabled={page.page <= 1} onClick={() => setPage(page.page - 1)}>
                    上一页
                  </button>
                  <button
                    type="button"
                    className="btn h-7"
                    disabled={page.page >= totalPages}
                    onClick={() => setPage(page.page + 1)}
                  >
                    下一页
                  </button>
                  <span className="ml-auto text-[11px] text-slate-400">点文件名用系统默认程序打开，不会改动文件</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-md border-2 border-dashed border-brand bg-[#eef4fb]/70 text-[13px] text-brand">
          松手把文件加进「{detail?.workspace.name ?? '新窗口'}」
        </div>
      )}

      <Modal
        open={renameOpen}
        title="窗口信息"
        width={460}
        onClose={() => setRenameOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRenameOpen(false)}>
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
            <div className="label mb-1">窗口名称</div>
            <input className="input" value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} placeholder="如：100T 闭式塔" />
          </div>
          <div>
            <div className="label mb-1">备注</div>
            <textarea
              className="input h-20 resize-none"
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              placeholder="如：2026 年安哥拉订单，含图纸和配置单"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
