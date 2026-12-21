import { useEffect, useRef, useState } from 'react'
import { LIBRARY_CATEGORY_LABELS } from '@shared/constants'
import type { LibraryCategory, LibraryDirNode, LibraryFile } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import { useLibraryStore } from '@features/library/ui/store'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'

const LIBRARY_DIRS_TARGET = {
  path: '/library?tab=index',
  anchorId: 'library-dirs',
  label: '资料库 · 来源目录'
}

const CATEGORY_BADGE: Record<LibraryCategory, string> = {
  closed: 'bg-[#eef4fb] text-[#1e5aa8]',
  open: 'bg-[#eaf7ef] text-[#1e7a3f]',
  other: 'bg-[#f1f3f5] text-[#5c6670]'
}

const TYPE_GROUPS: { label: string; exts: string[] }[] = [
  { label: '全部类型', exts: [] },
  { label: '三维图纸', exts: ['ipt', 'iam', 'idw', 'sldprt', 'sldasm', 'stp', 'step', 'igs', 'iges', 'x_t'] },
  { label: 'CAD 图纸', exts: ['dwg', 'dxf'] },
  { label: 'Excel / CSV', exts: ['xlsx', 'xls', 'csv'] },
  { label: 'PDF', exts: ['pdf'] },
  { label: 'Word', exts: ['doc', 'docx'] },
  { label: '图片', exts: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'tif', 'tiff'] },
  { label: '压缩包', exts: ['zip', 'rar', '7z'] }
]

/** 目录名：Windows 路径按反斜杠或斜杠切最后一段 */
function tailOf(dir: string): string {
  const parts = dir.split(/[\\/]+/).filter((item) => item.length > 0)
  return parts[parts.length - 1] ?? dir
}

interface DirNodeProps {
  node: LibraryDirNode
  depth: number
  selected: string
  onSelect: (dir: string) => void
  primary?: boolean
}

function DirNode({ node, depth, selected, onSelect, primary }: DirNodeProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [children, setChildren] = useState<LibraryDirNode[] | null>(null)

  const toggle = async (): Promise<void> => {
    if (!open && children === null) {
      const result = await window.api.library.tree(node.path)
      if (result.ok) setChildren(result.data)
    }
    setOpen((previous) => !previous)
  }

  return (
    <div>
      <div
        className={`flex items-center gap-1 rounded py-0.5 pr-1 text-[12px] ${
          selected === node.path ? 'bg-[rgba(45,212,231,0.14)] text-brand' : 'text-slate-600 hover:bg-slate-50'
        }`}
        style={{ paddingLeft: 6 + depth * 12 }}
      >
        <button
          type="button"
          className="w-3 shrink-0 text-[10px] text-slate-400"
          onClick={() => void toggle()}
          title={open ? '收起' : '展开'}
        >
          {open ? '▾' : '▸'}
        </button>
        <button
          type="button"
          className={`min-w-0 flex-1 truncate text-left ${primary ? 'font-medium text-slate-700' : ''}`}
          title={node.path}
          onClick={() => onSelect(node.path)}
        >
          {node.name}
        </button>
        <span className="shrink-0 text-[10px] text-slate-400">{node.totalFiles}</span>
      </div>
      {open &&
        children?.map((child) => (
          <DirNode key={child.path} node={child} depth={depth + 1} selected={selected} onSelect={onSelect} />
        ))}
    </div>
  )
}

export default function IndexTab({ initialKeyword }: { initialKeyword?: string }): JSX.Element {
  const stats = useLibraryStore((state) => state.stats)
  const keyword = useLibraryStore((state) => state.keyword)
  const category = useLibraryStore((state) => state.category)
  const dir = useLibraryStore((state) => state.dir)
  const exts = useLibraryStore((state) => state.exts)
  const page = useLibraryStore((state) => state.page)
  const loading = useLibraryStore((state) => state.loading)
  const setKeyword = useLibraryStore((state) => state.setKeyword)
  const setCategory = useLibraryStore((state) => state.setCategory)
  const setDir = useLibraryStore((state) => state.setDir)
  const setExts = useLibraryStore((state) => state.setExts)
  const setPage = useLibraryStore((state) => state.setPage)
  const loadStats = useLibraryStore((state) => state.loadStats)
  const loadPage = useLibraryStore((state) => state.loadPage)

  const [scanning, setScanning] = useState(false)
  const [scanHint, setScanHint] = useState('')
  const [allowPartial, setAllowPartial] = useState(false)
  const [cancelRequested, setCancelRequested] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [pickingRoot, setPickingRoot] = useState(false)
  const [removingRoot, setRemovingRoot] = useState('')

  const roots = stats?.roots ?? []

  useEffect(() => {
    void loadStats()
    void loadPage()
    if (initialKeyword) setKeyword(initialKeyword)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStats, loadPage])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPage()
    }, 250)
    return () => window.clearTimeout(timer)
  }, [keyword, category, dir, exts, loadPage])

  const pollRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current)
        pollRef.current = null
      }
    },
    []
  )

  const runScan = async (): Promise<void> => {
    if (roots.length === 0) {
      toastError('还没有来源目录，先点“＋添加目录”选一个文件夹', LIBRARY_DIRS_TARGET)
      return
    }
    setScanning(true)
    setCancelRequested(false)
    setScanHint('正在盘点目录…')
    const poll = window.setInterval(() => {
      void window.api.library.stats().then((result) => {
        if (result.ok && result.data.scanning) {
          const sample = result.data.currentDir
          setScanHint(
            `已扫到 ${result.data.scanned} 个文件｜已抽内容 ${result.data.extracted} 个｜${
              sample.length > 52 ? `…${sample.slice(-50)}` : sample
            }`
          )
        }
      })
    }, 1000)
    pollRef.current = poll
    const result = await window.api.library.scan({ allowPartial })
    window.clearInterval(poll)
    pollRef.current = null
    setScanning(false)
    setCancelRequested(false)
    setScanHint('')
    if (!result.ok) {
      toastError(result.error, LIBRARY_DIRS_TARGET)
      return
    }
    const partialNote = result.data.partial
      ? `（部分扫描，跳过 ${result.data.skippedCount ?? 0} 个不可访问目录/文件）`
      : ''
    toastSuccess(
      `索引完成：${result.data.totalFiles} 个文件，用时 ${Math.round(result.data.elapsedMs / 1000)} 秒${partialNote}`
    )
    await loadStats()
    await loadPage()
  }

  const cancelScan = async (): Promise<void> => {
    if (!scanning || cancelRequested) return
    setCancelRequested(true)
    const result = await window.api.library.cancelScan()
    if (!result.ok) {
      setCancelRequested(false)
      toastError(result.error)
      return
    }
    setScanHint('正在取消，旧索引会保留…')
  }

  const runExport = async (): Promise<void> => {
    setExporting(true)
    const result = await window.api.library.exportIndex()
    setExporting(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已导出 ${result.data.totalFiles} 条索引到 ${result.data.csvPath}`)
  }

  const addRoot = async (): Promise<void> => {
    setPickingRoot(true)
    const picked = await window.api.library.pickRoot()
    if (!picked.ok) {
      setPickingRoot(false)
      toastError(picked.error, LIBRARY_DIRS_TARGET)
      return
    }
    if (!picked.data) {
      setPickingRoot(false)
      return
    }
    const added = await window.api.library.addRoot(picked.data)
    setPickingRoot(false)
    if (!added.ok) {
      toastError(added.error, LIBRARY_DIRS_TARGET)
      return
    }
    await loadStats()
    setDir('')
    toastSuccess(`已加入来源目录：${picked.data}，正在重建索引…`)
    await runScan()
  }

  const removeRoot = async (root: string): Promise<void> => {
    setRemovingRoot(root)
    const result = await window.api.library.removeRoot(root)
    setRemovingRoot('')
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (dir && (dir === root || dir.startsWith(`${root}\\`))) setDir('')
    await loadStats()
    await loadPage()
    toastSuccess('已从资料库移除，磁盘上的文件没有动')
  }

  const openFile = async (file: LibraryFile): Promise<void> => {
    const result = await window.api.library.open(file.path)
    if (!result.ok) toastError(result.error)
  }

  const revealFile = async (file: LibraryFile): Promise<void> => {
    const result = await window.api.library.reveal(file.path)
    if (!result.ok) toastError(result.error)
  }

  const copyPath = async (file: LibraryFile): Promise<void> => {
    await navigator.clipboard.writeText(file.path)
    toastSuccess('路径已复制')
  }

  const changeCategory = async (file: LibraryFile, next: LibraryCategory): Promise<void> => {
    const result = await window.api.library.setCategory(file.path, next)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await loadPage()
    await loadStats()
  }

  const tagDir = async (next: LibraryCategory): Promise<void> => {
    if (!dir) return
    const result = await window.api.library.setDirCategory(dir, next)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已把 ${result.data} 个文件归为「${LIBRARY_CATEGORY_LABELS[next]}」`)
    await loadPage()
    await loadStats()
  }

  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize))
  const hasIndex = (stats?.totalFiles ?? 0) > 0
  const currentDirName = dir ? tailOf(dir) : '全部目录'
  const rootNodes: LibraryDirNode[] = roots.map((root) => ({
    path: root,
    name: tailOf(root),
    directFiles: 0,
    totalFiles: stats?.byRoot[root] ?? 0,
    totalBytes: 0
  }))

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-slate-500">
          {roots.length} 个来源目录 · {hasIndex ? stats?.totalFiles.toLocaleString() : 0} 个文件 · 内容已抽取{' '}
          {stats?.extracted ?? 0} 个
        </span>
        <div className="ml-auto flex items-center gap-2">
          <label
            className="flex items-center gap-1 text-[12px] text-slate-500"
            title="默认严格模式：来源目录缺失或不可读时整次扫描失败并保留旧索引。勾选后跳过不可访问目录，结果会标记为部分扫描。"
          >
            <input
              type="checkbox"
              checked={allowPartial}
              disabled={scanning}
              onChange={(event) => setAllowPartial(event.target.checked)}
            />
            允许跳过不可访问目录
          </label>
          <button type="button" className="btn" disabled={exporting || !hasIndex} onClick={() => void runExport()}>
            {exporting ? '导出中…' : '导出索引'}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={scanning}
            title={roots.length === 0 ? '先添加来源目录' : undefined}
            onClick={() => void runScan()}
          >
            {scanning ? '扫描中…' : hasIndex ? '重建索引' : '开始扫描'}
          </button>
        </div>
      </div>

      <div className="card px-3 py-2" data-issue-anchor="library-dirs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-slate-500">扫描这些文件夹：</span>
          {roots.length === 0 && (
            <span className="text-[12px] italic text-slate-400">还没有来源目录，点右侧“＋ 添加目录”选一个</span>
          )}
          {roots.map((root) => (
            <span
              key={root}
              className="flex max-w-[320px] items-center gap-1 rounded border border-line bg-[#0b1b2a] py-0.5 pl-2 pr-1 font-mono text-[11px] text-slate-600"
              title={root}
            >
              <span className="min-w-0 truncate">{tailOf(root)}</span>
              <span className="shrink-0 text-slate-400">·</span>
              <span className="shrink-0 tabular-nums text-slate-400">{(stats?.byRoot[root] ?? 0).toLocaleString()}</span>
              <button
                type="button"
                className="ml-1 shrink-0 rounded px-1 text-[11px] text-slate-400 hover:bg-[rgba(240,107,120,0.15)] hover:text-[#ff9aa5] disabled:cursor-not-allowed disabled:opacity-40"
                title="从资料库移除这个来源（不删磁盘文件，随时可以再加回来）"
                disabled={removingRoot === root || scanning}
                onClick={() => void removeRoot(root)}
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="rounded border border-dashed border-line px-2 py-0.5 text-[12px] text-slate-500 hover:border-brand hover:text-brand"
            disabled={pickingRoot || scanning}
            onClick={() => void addRoot()}
          >
            {pickingRoot ? '选择中…' : roots.length === 0 ? '＋ 添加目录（先选一个文件夹）' : '＋ 添加目录'}
          </button>
        </div>
        <div className="mt-1 text-[11px] leading-relaxed text-slate-400">
          只读索引：文件留在原目录，不复制也不改动。扫描记录可以随时全部关掉，文件仍在原处。目录连同子目录一起扫；Excel / Word / 文本类文件会抽出内容摘要和塔型、尺寸、功率等关键词，可直接搜内容。
        </div>
      </div>

      {scanning && (
        <div className="card flex items-center gap-2 px-3 py-2 text-[12px] text-slate-500">
          <span className="text-brand">正在扫描</span>
          <span className="min-w-0 flex-1 truncate">{scanHint}</span>
          <button type="button" className="btn h-7" disabled={cancelRequested} onClick={() => void cancelScan()}>
            {cancelRequested ? '取消中…' : '取消扫描（保留旧索引）'}
          </button>
        </div>
      )}

      {!scanning && stats?.lastScanAt && (
        <div className="text-[11px] text-slate-400">
          上次扫描：{formatDateTime(stats.lastScanAt)}｜共 {stats.totalFiles.toLocaleString()} 个文件，
          {formatBytes(stats.totalBytes)}
          {stats.partial ? `｜部分扫描（跳过 ${stats.skippedCount ?? 0} 项）` : ''}
        </div>
      )}

      <div className="card flex flex-wrap items-center gap-2 px-3 py-2">
        <input
          className="input max-w-[300px]"
          placeholder="搜文件名、目录或内容，如 KBL-300T"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`rounded border px-2 py-1 text-[12px] ${
              category === '' ? 'border-brand bg-[rgba(45,212,231,0.14)] text-brand' : 'border-line text-slate-600 hover:border-brand'
            }`}
            onClick={() => setCategory('')}
          >
            全部 {stats ? stats.totalFiles.toLocaleString() : 0}
          </button>
          {(['closed', 'open', 'other'] as LibraryCategory[]).map((item) => (
            <button
              key={item}
              type="button"
              className={`rounded border px-2 py-1 text-[12px] ${
                category === item ? 'border-brand bg-[rgba(45,212,231,0.14)] text-brand' : 'border-line text-slate-600 hover:border-brand'
              }`}
              onClick={() => setCategory(item)}
            >
              {LIBRARY_CATEGORY_LABELS[item]} {stats ? (stats.byCategory[item] ?? 0).toLocaleString() : 0}
            </button>
          ))}
        </div>
        <select
          className="input max-w-[130px]"
          value={exts.join(',')}
          onChange={(event) => {
            const picked = TYPE_GROUPS.find((group) => group.exts.join(',') === event.target.value)
            setExts(picked?.exts ?? [])
          }}
        >
          {TYPE_GROUPS.map((group) => (
            <option key={group.label} value={group.exts.join(',')}>
              {group.label}
            </option>
          ))}
        </select>
        {dir && (
          <button type="button" className="text-[12px] text-brand hover:underline" onClick={() => setDir('')}>
            取消目录筛选：{currentDirName}
          </button>
        )}
        <span className="ml-auto text-[12px] text-slate-400">
          {loading ? '加载中…' : `共 ${page.total.toLocaleString()} 个文件`}
        </span>
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="tech-panel flex w-[232px] shrink-0 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-2 py-1.5">
            <button
              type="button"
              className={`text-[12px] ${dir === '' ? 'font-medium text-brand' : 'text-slate-600'}`}
              onClick={() => setDir('')}
            >
              全部目录
            </button>
            {dir && (
              <div className="flex gap-2 text-[11px]">
                <button type="button" className="text-[#a9c6ff] hover:underline" onClick={() => void tagDir('closed')}>
                  设为闭式
                </button>
                <button type="button" className="text-[#7ee2b8] hover:underline" onClick={() => void tagDir('open')}>
                  设为开式
                </button>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-1">
            {rootNodes.map((node) => (
              <DirNode key={node.path} node={node} depth={0} selected={dir} onSelect={setDir} primary />
            ))}
            {rootNodes.length === 0 && (
              <div className="px-3 py-4 text-[12px] leading-relaxed text-slate-400">
                还没有来源目录。
                <br />
                点上方“添加目录”选一个文件夹，再点“开始扫描”。
              </div>
            )}
          </div>
        </div>

        <div className="tech-panel flex min-w-0 flex-1 flex-col overflow-hidden">
          {!hasIndex ? (
            roots.length === 0 ? (
              <EmptyState
                title="还没有来源目录"
                description="点上方“＋ 添加目录”选一个文件夹（可以选多个）。资料库只读索引：文件留在原处，不复制也不改动；哪天不想扫了，把来源全部关掉就行。"
                action={
                  <button type="button" className="btn-primary" disabled={pickingRoot} onClick={() => void addRoot()}>
                    {pickingRoot ? '选择中…' : '添加目录'}
                  </button>
                }
              />
            ) : (
              <EmptyState
                title="索引还没建"
                description="先在顶部确认来源目录，再点“开始扫描”：只读文件名、大小和可解析文件的内容，不复制也不改文件。扫完就能按“闭式 / 开式”分类、按内容关键词查。"
                action={
                  <button type="button" className="btn" disabled={scanning} onClick={() => void runScan()}>
                    开始扫描
                  </button>
                }
              />
            )
          ) : page.items.length === 0 ? (
            <EmptyState
              title="没有匹配的文件"
              description="换个关键字（可以搜内容里的塔型、尺寸），或清掉分类 / 类型筛选再试。如果刚换了来源目录，可点右上角「重建索引」。"
            />
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[760px] border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="th w-[260px]">文件名 / 所在目录</th>
                      <th className="th w-[84px]">分类</th>
                      <th className="th w-[46px]">类型</th>
                      <th className="th w-[60px]">大小</th>
                      <th className="th hidden w-[108px] whitespace-nowrap 2xl:table-cell">修改时间</th>
                      <th className="th min-w-[220px]">内容摘要</th>
                      <th className="th sticky right-0 z-20 w-[148px] border-l border-l-[#29445a] bg-[#0c1f31]">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((file) => {
                      const relDir = file.dir.replace(file.root, '').replace(/^[\\/]/, '')
                      const detail = [file.summary, file.keywords ? `关键词：${file.keywords}` : '']
                        .filter((item) => item.length > 0)
                        .join('\n')
                      return (
                        <tr key={file.path}>
                          <td className="td">
                            <button
                              type="button"
                              className="block max-w-[244px] truncate text-left text-brand hover:underline"
                              title={`${file.path}\n修改时间 ${formatDateTime(file.modifiedAt)}`}
                              onClick={() => void openFile(file)}
                            >
                              {file.name}
                            </button>
                            <span
                              className="block max-w-[244px] truncate text-[10px] text-slate-400"
                              title={`${file.root}\\${relDir}`}
                            >
                              {relDir || tailOf(file.root)}
                            </span>
                          </td>
                          <td className="td">
                            <div className="flex items-center gap-1">
                              <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] ${CATEGORY_BADGE[file.category]}`}>
                                {LIBRARY_CATEGORY_LABELS[file.category]}
                              </span>
                              {file.categorySource === 'manual' && <span className="text-[10px] text-slate-400">人工</span>}
                            </div>
                          </td>
                          <td className="td text-slate-500">{file.ext ? file.ext.toUpperCase() : '—'}</td>
                          <td className="td whitespace-nowrap tabular-nums text-slate-500">{formatBytes(file.sizeBytes)}</td>
                          <td className="td hidden whitespace-nowrap tabular-nums text-slate-500 2xl:table-cell">
                            {formatDateTime(file.modifiedAt)}
                          </td>
                          <td className="td">
                            {file.summary ? (
                              <span className="line-clamp-2 text-[12px] leading-snug text-slate-600" title={detail}>
                                {file.summary}
                              </span>
                            ) : file.keywords ? (
                              <span className="block truncate font-mono text-[11px] text-slate-500" title={detail}>
                                {file.keywords}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-400" title="这类文件（图纸 / PDF / 压缩包）不走内容解析">
                                —
                              </span>
                            )}
                          </td>
                          <td className="td sticky right-0 z-10 border-l border-l-[#29445a] bg-[#10263a]">
                            <div className="flex items-center gap-2 whitespace-nowrap text-[12px]">
                              <button type="button" className="text-brand hover:underline" onClick={() => void revealFile(file)}>
                                定位
                              </button>
                              <button type="button" className="text-brand hover:underline" onClick={() => void copyPath(file)}>
                                复制
                              </button>
                              <select
                                className="h-6 rounded border border-line bg-[#0b1b2a] px-1 text-[11px] text-slate-600"
                                value={file.category}
                                onChange={(event) => void changeCategory(file, event.target.value as LibraryCategory)}
                              >
                                <option value="closed">闭式</option>
                                <option value="open">开式</option>
                                <option value="other">未分类</option>
                              </select>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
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
                <button type="button" className="btn h-7" disabled={page.page >= totalPages} onClick={() => setPage(page.page + 1)}>
                  下一页
                </button>
                <span className="ml-auto text-[11px] text-slate-400">打开文件用系统默认程序；这里只读，不会改文件内容</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}