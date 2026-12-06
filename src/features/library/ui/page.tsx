import { useEffect, useRef, useState } from 'react'
import { LIBRARY_CATEGORY_LABELS } from '@shared/constants'
import type { LibraryCategory, LibraryDirNode, LibraryFile } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import { useLibraryStore } from '@features/library/ui/store'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'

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

interface DirNodeProps {
  node: LibraryDirNode
  depth: number
  selected: string
  onSelect: (dir: string) => void
}

function DirNode({ node, depth, selected, onSelect }: DirNodeProps): JSX.Element {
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
          selected === node.path ? 'bg-[#eef4fb] text-brand' : 'text-slate-600 hover:bg-slate-50'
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
        <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => onSelect(node.path)}>
          {node.name}
        </button>
        <span className="shrink-0 text-[10px] text-slate-400">{node.totalFiles}</span>
      </div>
      {open && children?.map((child) => (
        <DirNode key={child.path} node={child} depth={depth + 1} selected={selected} onSelect={onSelect} />
      ))}
    </div>
  )
}

export default function Library(): JSX.Element {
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

  const [rootDirs, setRootDirs] = useState<LibraryDirNode[]>([])
  const [scanning, setScanning] = useState(false)
  const [scanHint, setScanHint] = useState('')
  const [exporting, setExporting] = useState(false)
  const [rootPath, setRootPath] = useState('G:\\lc')

  useEffect(() => {
    void loadStats()
    void loadPage()
  }, [loadStats, loadPage])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPage()
    }, 250)
    return () => window.clearTimeout(timer)
  }, [keyword, category, dir, exts, loadPage])

  useEffect(() => {
    const loadRoot = async (): Promise<void> => {
      const result = await window.api.settings.get()
      if (!result.ok) return
      const root = result.data.libraryRoot
      setRootPath(root)
      const tree = await window.api.library.tree(root)
      if (tree.ok) setRootDirs(tree.data)
    }
    void loadRoot()
  }, [])

  const pollRef = useRef<number | null>(null)
  // 扫到一半切去别的页面，把进度轮询停掉，别在一个已经卸载的页面上一直问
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
    setScanning(true)
    setScanHint('正在盘点目录…')
    const poll = window.setInterval(() => {
      void window.api.library.stats().then((result) => {
        if (result.ok && result.data.scanning) {
          setScanHint(`已扫到 ${result.data.scanned} 个文件｜${result.data.currentDir}`)
        }
      })
    }, 1000)
    pollRef.current = poll
    const result = await window.api.library.scan()
    window.clearInterval(poll)
    pollRef.current = null
    setScanning(false)
    setScanHint('')
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(
      `索引完成：${result.data.totalFiles} 个文件，用时 ${Math.round(result.data.elapsedMs / 1000)} 秒`
    )
    await loadStats()
    const tree = await window.api.library.tree(rootPath)
    if (tree.ok) setRootDirs(tree.data)
    await loadPage()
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
  const currentDirName = dir ? dir.replace(rootPath, '').replace(/^\\/, '') || '资料库根目录' : '全部目录'

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="page-title">资料库</h1>
        <span className="rounded bg-[#f1f3f5] px-2 py-0.5 font-mono text-[11px] text-slate-500">{rootPath}</span>
        <span className="text-[11px] text-slate-400">文件留在原目录，界面只读不改</span>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn" disabled={exporting || !hasIndex} onClick={() => void runExport()}>
            {exporting ? '导出中…' : '导出索引'}
          </button>
          <button type="button" className="btn-primary" disabled={scanning} onClick={() => void runScan()}>
            {scanning ? '扫描中…' : hasIndex ? '重建索引' : '开始扫描'}
          </button>
        </div>
      </div>

      {scanning && (
        <div className="card px-3 py-2 text-[12px] text-slate-500">
          <span className="text-brand">正在扫描</span>
          <span className="ml-2">{scanHint}</span>
        </div>
      )}

      {!scanning && stats?.lastScanAt && (
        <div className="text-[11px] text-slate-400">
          上次扫描：{formatDateTime(stats.lastScanAt)}｜共 {stats.totalFiles.toLocaleString()} 个文件，
          {formatBytes(stats.totalBytes)}
        </div>
      )}

      <div className="card flex flex-wrap items-center gap-2 px-3 py-2">
        <input
          className="input max-w-[260px]"
          placeholder="搜文件名或所在目录"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`rounded border px-2 py-1 text-[12px] ${
              category === '' ? 'border-brand bg-[#eef4fb] text-brand' : 'border-line text-slate-600 hover:border-brand'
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
                category === item ? 'border-brand bg-[#eef4fb] text-brand' : 'border-line text-slate-600 hover:border-brand'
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
        <div className="card flex w-[260px] shrink-0 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-2 py-1.5">
            <button
              type="button"
              className={`text-[12px] ${dir === '' ? 'text-brand font-medium' : 'text-slate-600'}`}
              onClick={() => setDir('')}
            >
              全部目录
            </button>
            {dir && (
              <div className="flex gap-2 text-[11px]">
                <button type="button" className="text-[#1e5aa8] hover:underline" onClick={() => void tagDir('closed')}>
                  设为闭式
                </button>
                <button type="button" className="text-[#1e7a3f] hover:underline" onClick={() => void tagDir('open')}>
                  设为开式
                </button>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-1">
            {rootDirs.map((node) => (
              <DirNode key={node.path} node={node} depth={0} selected={dir} onSelect={setDir} />
            ))}
            {rootDirs.length === 0 && (
              <div className="px-3 py-4 text-[12px] leading-relaxed text-slate-400">
                还没有目录数据。
                <br />
                先点右上角“开始扫描”，把 {rootPath} 盘一遍。
              </div>
            )}
          </div>
        </div>

        <div className="card flex min-w-0 flex-1 flex-col overflow-hidden">
          {!hasIndex ? (
            <EmptyState
              title="索引还没建"
              description="点“开始扫描”把 G:\lc 里的文件盘一遍：只读文件名、大小、修改时间，不复制也不改文件。盘完就能按“闭式 / 开式”分类查。"
              action={
                <button type="button" className="btn" disabled={scanning} onClick={() => void runScan()}>
                  开始扫描
                </button>
              }
            />
          ) : page.items.length === 0 ? (
            <EmptyState title="没有匹配的文件" description="换个关键字，或清掉分类 / 类型筛选再试。" />
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="th">文件名</th>
                      <th className="th w-[104px]">分类</th>
                      <th className="th w-[58px]">类型</th>
                      <th className="th w-[78px]">大小</th>
                      <th className="th w-[132px] whitespace-nowrap">修改时间</th>
                      <th className="th">所在目录</th>
                      <th className="th sticky right-0 z-20 w-[166px] border-l border-l-[#e8ecf3]">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((file) => (
                      <tr key={file.path} className="even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                        <td className="td">
                          <button
                            type="button"
                            className="block max-w-[300px] truncate text-left text-brand hover:underline"
                            title={file.path}
                            onClick={() => void openFile(file)}
                          >
                            {file.name}
                          </button>
                        </td>
                        <td className="td">
                          <div className="flex items-center gap-1">
                            <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] ${CATEGORY_BADGE[file.category]}`}>
                              {LIBRARY_CATEGORY_LABELS[file.category]}
                            </span>
                            {file.categorySource === 'manual' && (
                              <span className="text-[10px] text-slate-400">人工</span>
                            )}
                          </div>
                        </td>
                        <td className="td text-slate-500">{file.ext ? file.ext.toUpperCase() : '—'}</td>
                        <td className="td whitespace-nowrap tabular-nums text-slate-500">{formatBytes(file.sizeBytes)}</td>
                        <td className="td whitespace-nowrap tabular-nums text-slate-500">{formatDateTime(file.modifiedAt)}</td>
                        <td className="td">
                          <span className="block max-w-[220px] truncate text-slate-400" title={file.dir}>
                            {file.dir.replace(rootPath, '') || '\\'}
                          </span>
                        </td>
                        <td className="td sticky right-0 z-10 border-l border-l-[#f0f2f7] bg-white">
                          <div className="flex items-center gap-2 whitespace-nowrap text-[12px]">
                            <button type="button" className="text-brand hover:underline" onClick={() => void revealFile(file)}>
                              定位
                            </button>
                            <button type="button" className="text-brand hover:underline" onClick={() => void copyPath(file)}>
                              复制
                            </button>
                            <select
                              className="h-6 rounded border border-line bg-white px-1 text-[11px] text-slate-600"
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
                <span className="ml-auto text-[11px] text-slate-400">
                  打开文件用系统默认程序；这里只读，不会改文件内容
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
