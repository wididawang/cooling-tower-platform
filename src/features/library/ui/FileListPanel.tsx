import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  DatabaseZap,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  MoreHorizontal
} from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@renderer/components/ui/cn'
import { DataTable, EmptyState, InfoCard, LoadingState, SearchInput, SecondaryButton, SelectInput } from '@renderer/components/v4'
import type { DataTableColumn, SelectOption } from '@renderer/components/v4'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import type {
  LibraryFile,
  LibraryFileContentStatus,
  LibrarySearchItem,
  LibrarySearchMatchSource,
  LibrarySearchOrder,
  LibrarySearchResult,
  LibrarySearchScope,
  LibrarySearchSort
} from '../types'
import { fileTypeLabel } from './libraryTree'

export interface LibraryCrumb {
  id: string | null
  name: string
}

export type FileAction =
  | 'rename'
  | 'move'
  | 'copy'
  | 'download'
  | 'open'
  | 'version'
  | 'retry'
  | 'locate'
  | 'delete'

export interface FileListPanelProps {
  breadcrumb: LibraryCrumb[]
  /** browse 普通目录浏览；recent 最近添加（跨全部资料，按创建时间倒序） */
  view: 'browse' | 'recent'
  onNavigateFolder: (folderId: string | null) => void
  items: LibrarySearchItem[]
  result: LibrarySearchResult | null
  loading: boolean
  keyword: string
  onKeywordChange: (value: string) => void
  typeFilter: string
  onTypeFilterChange: (value: string) => void
  typeOptions: SelectOption[]
  searchScope: LibrarySearchScope
  onSearchScopeChange: (scope: LibrarySearchScope) => void
  canScopeFolder: boolean
  sort: LibrarySearchSort
  onSortChange: (sort: LibrarySearchSort) => void
  order: LibrarySearchOrder
  onOrderToggle: () => void
  page: number
  onPageChange: (page: number) => void
  onRebuildIndex: () => void
  rebuildingIndex: boolean
  viewMode: 'list' | 'grid'
  onViewModeChange: (mode: 'list' | 'grid') => void
  selectedFileId: string | null
  selectedFolderId: string | null
  onSelectItem: (item: LibrarySearchItem) => void
  onFileAction: (action: FileAction, file: LibraryFile) => void
  onClearFilters: () => void
}

export function parseStatusLabel(status: LibraryFileContentStatus): string {
  switch (status) {
    case 'pending':
      return '等待解析'
    case 'processing':
      return '解析中'
    case 'completed':
      return '已解析'
    case 'failed':
      return '解析失败'
    case 'unsupported':
      return '暂不支持'
  }
}

const MATCH_SOURCE_LABELS: Record<LibrarySearchMatchSource, string> = {
  name: '文件名',
  folder: '文件夹',
  metadata: '元数据',
  content: '正文'
}

const MATCH_SOURCE_TONES: Record<LibrarySearchMatchSource, string> = {
  name: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
  folder: 'border-violet-400/25 bg-violet-400/10 text-violet-200',
  metadata: 'border-slate-400/20 bg-slate-400/10 text-slate-300',
  content: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
}

/** 列表内使用紧凑时间（MM-DD HH:mm），完整时间放在 title 提示里，避免窄列把表格撑出横向滚动 */
function shortDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function ParseStatusBadge({ status }: { status: LibraryFileContentStatus }): JSX.Element {
  const tone =
    status === 'completed'
      ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
      : status === 'failed'
        ? 'border-red-400/30 bg-red-400/10 text-red-300'
        : status === 'pending' || status === 'processing'
          ? 'border-sky-400/25 bg-sky-400/10 text-sky-300'
          : 'border-line bg-surface2/60 text-tertiary'
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10.5px] leading-4', tone)}>
      {parseStatusLabel(status)}
    </span>
  )
}

export function MatchSourceBadges({ sources }: { sources: LibrarySearchMatchSource[] }): JSX.Element | null {
  if (sources.length === 0) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {sources.map((source) => (
        <span
          key={source}
          className={cn('inline-flex items-center whitespace-nowrap rounded border px-1 py-px text-[10px] leading-4', MATCH_SOURCE_TONES[source])}
        >
          {MATCH_SOURCE_LABELS[source]}
        </span>
      ))}
    </span>
  )
}

function FileTypeIcon({ extension }: { extension: string | null }): JSX.Element {
  const ext = (extension ?? '').toLowerCase()
  const box = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface2/70 text-brand'
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) {
    return (
      <span className={box} aria-hidden="true">
        <FileImage size={16} />
      </span>
    )
  }
  if (['xls', 'xlsx', 'xlsm', 'csv'].includes(ext)) {
    return (
      <span className={box} aria-hidden="true">
        <FileSpreadsheet size={16} />
      </span>
    )
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
    return (
      <span className={box} aria-hidden="true">
        <FileArchive size={16} />
      </span>
    )
  }
  return (
    <span className={box} aria-hidden="true">
      <FileText size={16} />
    </span>
  )
}

const MENU_WIDTH = 188
const MENU_ROW_HEIGHT = 30

/** 空结果说明：区分“范围里没有文件”“文件未解析/不支持正文”和“确实没有匹配内容” */
function emptyStateInfo(result: LibrarySearchResult | null, filtered: boolean): { title: string; description: string } {
  if (!result) {
    return {
      title: '暂无文件',
      description: '点击右上角「上传文件」「导入文件夹」选择本地资料，或把文件直接拖拽到页面中导入到当前文件夹。'
    }
  }
  const stats = result.stats
  const unparsed = stats.pending + stats.processing
  if (stats.total === 0) {
    return {
      title: '当前范围还没有文件记录',
      description: '点击右上角「上传文件」「导入文件夹」导入资料；也可以在左侧新建文件夹整理资料。'
    }
  }
  if (!filtered) {
    return {
      title: '当前范围还没有文件记录',
      description: '点击右上角「上传文件」「导入文件夹」导入资料，或切换搜索范围到全部资料库。'
    }
  }
  if (stats.completed === 0 && unparsed > 0) {
    return {
      title: '没有匹配，且范围内文件尚未完成解析',
      description: `范围内共 ${stats.total} 个文件，其中 ${unparsed} 个未解析/解析中、${stats.unsupported} 个不支持正文解析、${stats.failed} 个解析失败。正文检索只对已解析完成的文件生效；未解析或不支持正文的文件可以按文件名、文件夹或文件类型查找。`
    }
  }
  const parts = [
    `已解析 ${stats.completed} 个`,
    unparsed > 0 ? `未解析/解析中 ${unparsed} 个` : null,
    stats.unsupported > 0 ? `不支持正文 ${stats.unsupported} 个` : null,
    stats.failed > 0 ? `解析失败 ${stats.failed} 个` : null
  ].filter(Boolean)
  return {
    title: '没有匹配的内容',
    description: `已按文件名、文件夹、元数据和已解析正文检索范围内 ${stats.total} 个文件（${parts.join('，')}）。未解析、解析失败或不支持正文的文件只能按文件名/文件夹/类型查找；CAD、图片、压缩包等格式暂不解析正文。`
  }
}

/** 中间资料管理区：面包屑 + 文件名/正文检索 + 三档搜索范围 + 类型/排序/分页 + 列表/网格 + 文件操作 */
export function FileListPanel({
  breadcrumb,
  view,
  onNavigateFolder,
  items,
  result,
  loading,
  keyword,
  onKeywordChange,
  typeFilter,
  onTypeFilterChange,
  typeOptions,
  searchScope,
  onSearchScopeChange,
  canScopeFolder,
  sort,
  onSortChange,
  order,
  onOrderToggle,
  page,
  onPageChange,
  onRebuildIndex,
  rebuildingIndex,
  viewMode,
  onViewModeChange,
  selectedFileId,
  selectedFolderId,
  onSelectItem,
  onFileAction,
  onClearFilters
}: FileListPanelProps): JSX.Element {
  const [menuState, setMenuState] = useState<{ file: LibraryFile; left: number; top: number } | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const keywordActive = keyword.trim().length > 0
  const compactKeywordLength = Array.from(keyword.trim().replace(/\s+/g, '')).length
  const shortKeywordFallback = keywordActive && compactKeywordLength > 0 && compactKeywordLength < 3
  const filtered = keywordActive || typeFilter !== 'all' || view === 'recent'
  const stats = result?.stats ?? null
  const totalCount = stats?.total ?? 0
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1
  const emptyInfo = emptyStateInfo(result, filtered)
  const showMatchDetail = keywordActive

  useEffect(() => {
    if (!menuState) return
    const close = (event: MouseEvent): void => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return
      setMenuState(null)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenuState(null)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuState])

  useEffect(() => {
    setMenuState(null)
  }, [selectedFolderId, viewMode, page, keyword, view])

  const menuItemsFor = (file: LibraryFile, currentFolderId: string | null): Array<{ action: FileAction; label: string; danger?: boolean }> => {
    const list: Array<{ action: FileAction; label: string; danger?: boolean }> = [
      { action: 'rename', label: '重命名' },
      { action: 'move', label: '移动到…' },
      { action: 'copy', label: '复制到…' },
      { action: 'download', label: '下载' },
      { action: 'open', label: '用系统程序打开' },
      { action: 'version', label: '上传新版本' }
    ]
    if (file.parseStatus === 'failed') list.push({ action: 'retry', label: '重新解析' })
    if (currentFolderId && file.folderId !== currentFolderId) list.push({ action: 'locate', label: '定位到所在文件夹' })
    else if (currentFolderId === null) list.push({ action: 'locate', label: '定位到所在文件夹' })
    list.push({ action: 'delete', label: '删除（软删除）', danger: true })
    return list
  }

  const openMenu = (file: LibraryFile, button: HTMLElement): void => {
    const rect = button.getBoundingClientRect()
    const menuHeight = menuItemsFor(file, selectedFolderId).length * MENU_ROW_HEIGHT + 12
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    const top = rect.bottom + 4 + menuHeight > window.innerHeight ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4
    setMenuState({ file, left, top })
  }

  const columns: DataTableColumn<LibrarySearchItem>[] = [
    {
      key: 'name',
      title: '文件名称',
      className: '!pl-2 !pr-1',
      headerClassName: '!pl-2 !pr-1',
      render: (item) => {
        const file = item.file
        return (
          <span className="flex min-w-0 items-start gap-2">
            <FileTypeIcon extension={file.extension} />
            <span className="min-w-0">
              <span className="block max-w-[200px] truncate text-[12.5px] font-medium text-primary" title={file.name}>
                {file.name}
              </span>
              <span className="block max-w-[200px] truncate text-[10.5px] text-tertiary" title={`${fileTypeLabel(file.extension)} · V${item.versionNumber} · ${file.storageKey}`}>
                {fileTypeLabel(file.extension)} · V{item.versionNumber} · 受管副本
              </span>
              {showMatchDetail ? (
                <span className="mt-1 block max-w-[320px]">
                  <MatchSourceBadges sources={item.matchSources} />
                  {item.snippet ? (
                    <span className="mt-1 block break-words text-[11px] leading-4 text-secondary" title={item.snippet}>
                      {item.snippet}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </span>
          </span>
        )
      }
    },
    {
      key: 'parse',
      title: '解析',
      width: 62,
      className: '!px-1',
      headerClassName: '!px-1',
      render: (item) => <ParseStatusBadge status={item.file.parseStatus} />
    },
    {
      key: 'size',
      title: '大小',
      width: 46,
      align: 'right',
      className: '!px-1',
      headerClassName: '!px-1',
      render: (item) => <span className="whitespace-nowrap text-[11px] text-secondary">{formatBytes(item.file.fileSize)}</span>
    },
    {
      key: 'updatedAt',
      title: '修改时间',
      width: 80,
      className: '!px-1',
      headerClassName: '!px-1',
      render: (item) => (
        <span className="whitespace-nowrap text-[11px] text-secondary" title={formatDateTime(item.file.updatedAt)}>
          {shortDateTime(item.file.updatedAt)}
        </span>
      )
    },
    {
      key: 'folder',
      title: '所在目录',
      width: 78,
      className: '!px-1',
      headerClassName: '!px-1',
      render: (item) => (
        <span className="block max-w-[70px] truncate text-[11px] text-secondary" title={item.folderPath || '—'}>
          {item.folderName || item.folderPath || '—'}
        </span>
      )
    },
    {
      key: 'actions',
      title: '操作',
      width: 66,
      className: '!px-1',
      headerClassName: '!px-1',
      render: (item) => (
        <span className="inline-flex items-center gap-1.5">
          <button
            type="button"
            className="v4-link inline-flex items-center whitespace-nowrap text-[11.5px]"
            onClick={(event) => {
              event.stopPropagation()
              onSelectItem(item)
            }}
          >
            详情
          </button>
          <button
            type="button"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-tertiary transition-colors hover:bg-surface2 hover:text-primary"
            aria-label={`文件操作：${item.file.name}`}
            title="文件操作"
            onClick={(event) => {
              event.stopPropagation()
              if (menuState?.file.id === item.file.id) setMenuState(null)
              else openMenu(item.file, event.currentTarget)
            }}
          >
            <MoreHorizontal size={14} aria-hidden="true" />
          </button>
        </span>
      )
    }
  ]

  const renderGrid = (): ReactNode => {
    if (loading && items.length === 0) return <LoadingState variant="skeleton" rows={4} />
    if (items.length === 0) {
      return (
        <EmptyState
          icon={<FolderOpen size={20} />}
          title={emptyInfo.title}
          description={emptyInfo.description}
          action={
            filtered ? (
              <SecondaryButton size="sm" onClick={onClearFilters}>
                清空筛选
              </SecondaryButton>
            ) : undefined
          }
        />
      )
    }
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        {items.map((item) => {
          const file = item.file
          const selected = file.id === selectedFileId
          return (
            <button
              key={file.id}
              type="button"
              onClick={() => onSelectItem(item)}
              className={cn(
                'flex min-w-0 flex-col rounded-xl border p-3 text-left transition-colors',
                selected
                  ? 'border-brand/50 bg-brand-soft ring-1 ring-brand/20'
                  : 'border-line bg-surface2/40 hover:border-brand/35 hover:bg-surface2/70'
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <FileTypeIcon extension={file.extension} />
                <div className="flex items-center gap-1.5">
                  <ParseStatusBadge status={file.parseStatus} />
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`文件操作：${file.name}`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-tertiary hover:bg-surface2 hover:text-primary"
                    onClick={(event) => {
                      event.stopPropagation()
                      if (menuState?.file.id === file.id) setMenuState(null)
                      else openMenu(file, event.currentTarget)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        event.stopPropagation()
                        openMenu(file, event.currentTarget)
                      }
                    }}
                  >
                    <MoreHorizontal size={14} aria-hidden="true" />
                  </span>
                </div>
              </div>
              <div className="mt-2.5 truncate text-[12.5px] font-medium text-primary" title={file.name}>
                {file.name}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-tertiary">
                <span>{fileTypeLabel(file.extension)}</span>
                <span aria-hidden="true">·</span>
                <span>V{item.versionNumber}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(file.fileSize)}</span>
                <span aria-hidden="true">·</span>
                <span title={formatDateTime(file.updatedAt)}>{shortDateTime(file.updatedAt)}</span>
              </div>
              <div className="mt-1.5 truncate text-[11px] text-tertiary" title={item.folderPath || '—'}>
                目录：{item.folderPath || '—'}
              </div>
              {showMatchDetail && (item.matchSources.length > 0 || item.snippet) ? (
                <div className="mt-2 rounded-lg border border-line/70 bg-surface2/40 px-2 py-1.5">
                  <MatchSourceBadges sources={item.matchSources} />
                  {item.snippet ? (
                    <div className="mt-1 line-clamp-3 break-words text-[11px] leading-4 text-secondary" title={item.snippet}>
                      {item.snippet}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <span className="mt-3 inline-flex items-center gap-0.5 text-[11.5px] font-medium text-brand">
                查看详情与预览
                <ChevronRight size={12} aria-hidden="true" />
              </span>
            </button>
          )
        })}
      </div>
    )
  }

  const scopeOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: '全部资料库' },
      { value: 'subtree', label: '当前文件夹及子文件夹' },
      { value: 'folder', label: '当前文件夹' }
    ],
    []
  )

  const sortOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'name', label: '按名称' },
      { value: 'updated', label: '按修改时间' },
      { value: 'created', label: '按创建时间' },
      { value: 'size', label: '按文件大小' }
    ],
    []
  )

  return (
    <InfoCard padding="none" className="flex min-h-[560px] min-w-0 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <nav aria-label="当前文件夹路径" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-[12px]">
          {breadcrumb.map((item, index) => {
            const last = index === breadcrumb.length - 1
            return (
              <span key={`${item.id ?? 'root'}-${index}`} className="inline-flex min-w-0 items-center gap-1">
                {index > 0 ? <ChevronRight size={12} className="shrink-0 text-tertiary" aria-hidden="true" /> : null}
                {last ? (
                  <span className="max-w-[220px] truncate font-medium text-primary" aria-current="page" title={item.name}>
                    {item.name}
                    {view === 'recent' ? <span className="ml-1.5 text-[11px] font-normal text-tertiary">按创建时间倒序</span> : null}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="max-w-[180px] truncate rounded px-0.5 text-secondary hover:text-brand"
                    onClick={() => onNavigateFolder(item.id)}
                    title={item.name}
                  >
                    {item.name}
                  </button>
                )}
              </span>
            )
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <div className="flex items-center rounded-lg border border-line bg-surface2/40 p-0.5" role="group" aria-label="视图切换">
            <button
              type="button"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors',
                viewMode === 'list' ? 'bg-surface text-brand shadow-sm' : 'text-tertiary hover:text-primary'
              )}
              aria-pressed={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
            >
              <List size={13} aria-hidden="true" />
              列表
            </button>
            <button
              type="button"
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors',
                viewMode === 'grid' ? 'bg-surface text-brand shadow-sm' : 'text-tertiary hover:text-primary'
              )}
              aria-pressed={viewMode === 'grid'}
              onClick={() => onViewModeChange('grid')}
            >
              <LayoutGrid size={13} aria-hidden="true" />
              网格
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <SearchInput
          size="sm"
          value={keyword}
          onChange={onKeywordChange}
          placeholder="搜索文件名、文件夹或文件正文内容…"
          aria-label="搜索文件名、文件夹或文件正文"
          className="w-full max-w-[300px]"
        />
        <SelectInput
          value={view === 'recent' ? 'all' : searchScope}
          onChange={(value) => onSearchScopeChange(value === 'subtree' ? 'subtree' : value === 'folder' ? 'folder' : 'all')}
          options={scopeOptions}
          className="w-[178px]"
          selectClassName="v4-input-sm"
          disabled={!canScopeFolder || view === 'recent'}
        />
        <SelectInput
          value={typeFilter}
          onChange={onTypeFilterChange}
          options={typeOptions}
          className="w-[142px]"
          selectClassName="v4-input-sm"
        />
        <SelectInput
          value={sort}
          onChange={(value) =>
            onSortChange(value === 'updated' || value === 'created' || value === 'size' ? value : 'name')
          }
          options={sortOptions}
          className="w-[128px]"
          selectClassName="v4-input-sm"
        />
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-surface2/40 text-secondary transition-colors hover:border-brand/35 hover:text-brand"
          aria-label={order === 'asc' ? '当前升序，点击切换为降序' : '当前降序，点击切换为升序'}
          title={order === 'asc' ? '升序' : '降序'}
          onClick={onOrderToggle}
        >
          {order === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
        </button>
        <div className="ml-auto whitespace-nowrap text-[11.5px] text-tertiary">
          {keywordActive
            ? `找到 ${result?.total ?? 0} 个匹配 / 范围共 ${totalCount} 个`
            : typeFilter !== 'all' || searchScope !== 'all' || view === 'recent'
              ? `符合条件 ${result?.total ?? 0} / 范围共 ${totalCount} 个`
              : `共 ${totalCount} 个文件`}
        </div>
      </div>

      {result?.indexDegraded ? (
        <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11.5px] leading-5 text-amber-200">
          <span className="min-w-0 flex-1 break-words">
            {result.indexMessage ?? '全文索引暂不可用，已回退为文件名/文件夹匹配。'}
          </span>
          <SecondaryButton size="sm" onClick={onRebuildIndex} disabled={rebuildingIndex} icon={<DatabaseZap size={13} aria-hidden="true" />}>
            {rebuildingIndex ? '重建中…' : '重建索引'}
          </SecondaryButton>
        </div>
      ) : null}

      {keywordActive && stats ? (
        <div className="px-4 pt-2 text-[11px] leading-4 text-tertiary">
          检索范围：{searchScope === 'folder' ? '当前文件夹' : searchScope === 'subtree' ? '当前文件夹及子文件夹' : '全部资料库'}
          {' · '}范围内 {stats.total} 个文件：已解析 {stats.completed}，未解析/解析中 {stats.pending + stats.processing}，不支持正文{' '}
          {stats.unsupported}，解析失败 {stats.failed}。未解析或不支持正文的文件只能按文件名、文件夹、元数据查找。
          {shortKeywordFallback ? (
            <span className="text-sky-300">
              {' '}
              当前关键词少于 3 个字符，已自动使用正文 LIKE 回退检索（不使用 FTS5 trigram 索引）。
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 p-4">
        {viewMode === 'list' ? (
          loading && items.length === 0 ? (
            <LoadingState variant="skeleton" rows={5} />
          ) : (
            <DataTable
              columns={columns}
              rows={items}
              rowKey={(item) => item.file.id}
              selectedKey={selectedFileId}
              onRowClick={onSelectItem}
              density="compact"
              maxHeight="calc(100vh - 440px)"
              ariaLabel="资料库文件列表"
              empty={
                <EmptyState
                  icon={<FolderOpen size={20} />}
                  title={emptyInfo.title}
                  description={emptyInfo.description}
                  action={
                    filtered ? (
                      <SecondaryButton size="sm" onClick={onClearFilters}>
                        清空筛选
                      </SecondaryButton>
                    ) : undefined
                  }
                />
              }
            />
          )
        ) : (
          <div className="max-h-[calc(100vh-440px)] overflow-y-auto">{renderGrid()}</div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
        <div className="text-[11.5px] text-tertiary">
          {result
            ? `第 ${result.page} / ${totalPages} 页 · 每页 ${result.pageSize} 条${result.total > 0 ? ` · 共 ${result.total} 条结果` : ''}`
            : '—'}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="v4-link inline-flex items-center gap-1 whitespace-nowrap text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
            disabled={rebuildingIndex}
            title="从原始文件与解析记录重建全文检索索引（不影响受管文件与业务数据）"
            onClick={onRebuildIndex}
          >
            <DatabaseZap size={12} aria-hidden="true" />
            {rebuildingIndex ? '重建索引中…' : '重建全文索引'}
          </button>
          <span className="mx-1 h-3 w-px bg-line" aria-hidden="true" />
          <SecondaryButton size="sm" disabled={!result || result.page <= 1 || loading} onClick={() => onPageChange(Math.max(1, page - 1))}>
            上一页
          </SecondaryButton>
          <SecondaryButton
            size="sm"
            disabled={!result || result.page >= totalPages || loading}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          >
            下一页
          </SecondaryButton>
        </div>
      </div>

      {menuState
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`文件操作：${menuState.file.name}`}
              className="fixed z-[9999] rounded-xl border border-[rgba(110,180,255,0.22)] bg-[rgba(9,20,38,0.97)] p-1 shadow-2xl backdrop-blur-md"
              style={{ left: menuState.left, top: menuState.top, width: MENU_WIDTH }}
            >
              {menuItemsFor(menuState.file, selectedFolderId).map((item) => (
                <button
                  key={item.action}
                  type="button"
                  role="menuitem"
                  className={cn(
                    'flex h-[30px] w-full items-center rounded-lg px-2.5 text-left text-[12px] transition-colors',
                    item.danger ? 'text-red-300 hover:bg-red-500/15' : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  )}
                  onClick={() => {
                    const file = menuState.file
                    setMenuState(null)
                    onFileAction(item.action, file)
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </InfoCard>
  )
}