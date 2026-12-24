import { useMemo } from 'react'
import { ChevronDown, ChevronRight, Clock3, FilePlus2, Files, Folder, FolderInput, FolderOpen, FolderPlus, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { InfoCard, SecondaryButton } from '@renderer/components/v4'
import { cn } from '@renderer/components/ui/cn'
import type { LibraryFolderSummary } from '../types'
import { buildFolderTree } from './libraryTree'
import type { FolderTreeNode } from './libraryTree'

export interface FolderTreeProps {
  folders: LibraryFolderSummary[]
  currentFolder: LibraryFolderSummary | null
  selectedFolderId: string | null
  /** browse 普通浏览；recent 最近添加视图（跨全部资料，按创建时间倒序） */
  view: 'browse' | 'recent'
  expandedIds: ReadonlySet<string>
  loading: boolean
  refreshing: boolean
  totalFileCount: number
  onSelectFolder: (folderId: string | null) => void
  onSelectRecent: () => void
  onToggleExpand: (folderId: string) => void
  onRefresh: () => void
  onCreateRoot: () => void
  onCreateSub: (folder: LibraryFolderSummary) => void
  onRename: (folder: LibraryFolderSummary) => void
  onMove: (folder: LibraryFolderSummary) => void
  onDelete: (folder: LibraryFolderSummary) => void
}

/** 左侧文件夹目录树：多级展开/折叠、数量角标、新建/重命名/移动/删除当前文件夹 */
export function FolderTree({
  folders,
  currentFolder,
  selectedFolderId,
  view,
  expandedIds,
  loading,
  refreshing,
  totalFileCount,
  onSelectFolder,
  onSelectRecent,
  onToggleExpand,
  onRefresh,
  onCreateRoot,
  onCreateSub,
  onRename,
  onMove,
  onDelete
}: FolderTreeProps): JSX.Element {
  const roots = useMemo(() => buildFolderTree(folders), [folders])
  const hasFolders = folders.length > 0

  const renderNode = (node: FolderTreeNode, depth: number): JSX.Element => {
    const hasChildren = node.children.length > 0
    const expanded = expandedIds.has(node.id)
    const selected = view === 'browse' && selectedFolderId === node.id
    return (
      <div key={node.id}>
        <div
          role="treeitem"
          aria-selected={selected}
          aria-expanded={hasChildren ? expanded : undefined}
          tabIndex={0}
          className={cn(
            'group flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors',
            selected ? 'bg-brand-soft font-medium text-brand' : 'text-secondary hover:bg-surface2 hover:text-primary'
          )}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => onSelectFolder(node.id)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelectFolder(node.id)
            }
          }}
          title={hasFolders ? `${node.name}（直属 ${node.directFileCount} 个，含子目录 ${node.totalFileCount} 个）` : node.name}
        >
          {hasChildren ? (
            <button
              type="button"
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-tertiary hover:bg-surface3 hover:text-primary"
              aria-label={expanded ? `折叠 ${node.name}` : `展开 ${node.name}`}
              aria-expanded={expanded}
              onClick={(event) => {
                event.stopPropagation()
                onToggleExpand(node.id)
              }}
            >
              {expanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          {selected ? (
            <FolderOpen size={15} className="shrink-0 text-brand" aria-hidden="true" />
          ) : (
            <Folder size={15} className="shrink-0 text-tertiary" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
          <span
            className={cn(
              'shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums',
              selected ? 'bg-brand/10 text-brand' : 'text-tertiary'
            )}
          >
            {node.totalFileCount}
          </span>
        </div>
        {hasChildren && expanded ? <div role="group">{node.children.map((child) => renderNode(child, depth + 1))}</div> : null}
      </div>
    )
  }

  return (
    <InfoCard padding="none" className="flex min-h-[560px] min-w-0 flex-col overflow-hidden xl:sticky xl:top-0">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-primary">文件夹</div>
          <div className="mt-0.5 text-[11px] text-tertiary">{folders.length} 个文件夹</div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="v4-iconbtn"
            title="刷新目录与文件列表"
            aria-label="刷新目录与文件列表"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} aria-hidden="true" />
          </button>
          <SecondaryButton size="sm" icon={<FolderPlus size={13} aria-hidden="true" />} onClick={onCreateRoot}>
            新建
          </SecondaryButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2" role="tree" aria-label="资料库文件夹目录">
        <div
          role="treeitem"
          aria-selected={view === 'browse' && selectedFolderId === null}
          tabIndex={0}
          className={cn(
            'mb-1 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors',
            view === 'browse' && selectedFolderId === null
              ? 'bg-brand-soft font-medium text-brand'
              : 'text-secondary hover:bg-surface2 hover:text-primary'
          )}
          onClick={() => onSelectFolder(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelectFolder(null)
            }
          }}
        >
          <Files size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">全部资料</span>
          <span
            className={cn(
              'shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums',
              view === 'browse' && selectedFolderId === null ? 'bg-brand/10 text-brand' : 'text-tertiary'
            )}
          >
            {totalFileCount}
          </span>
        </div>

        <div
          role="treeitem"
          aria-selected={view === 'recent'}
          tabIndex={0}
          className={cn(
            'mb-1 flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors',
            view === 'recent' ? 'bg-brand-soft font-medium text-brand' : 'text-secondary hover:bg-surface2 hover:text-primary'
          )}
          onClick={onSelectRecent}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelectRecent()
            }
          }}
          title="最近添加到资料库的文件（跨全部文件夹，按创建时间倒序）"
        >
          <Clock3 size={15} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">最近添加</span>
        </div>

        {loading ? (
          <div className="px-2 py-6 text-center text-[12px] text-tertiary">正在读取文件夹…</div>
        ) : hasFolders ? (
          <div className="space-y-0.5">{roots.map((root) => renderNode(root, 0))}</div>
        ) : (
          <div className="mx-1 mt-2 rounded-xl border border-dashed border-line px-3 py-5 text-center">
            <Folder size={20} className="mx-auto text-tertiary" aria-hidden="true" />
            <div className="mt-2 text-[12px] text-secondary">还没有文件夹</div>
            <div className="mt-1 text-[11px] leading-5 text-tertiary">先新建一个文件夹，再在里面创建子文件夹整理资料。</div>
          </div>
        )}
      </div>

      <div className="border-t border-line bg-surface2/30 p-2.5">
        {currentFolder ? (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-[11.5px] font-medium text-secondary" title={currentFolder.name}>
                当前：{currentFolder.name}
              </span>
              <span className="shrink-0 text-[10.5px] text-tertiary">
                直属 {currentFolder.directFileCount} · 含子目录 {currentFolder.totalFileCount}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <SecondaryButton
                size="sm"
                className="justify-start px-2"
                icon={<FilePlus2 size={13} aria-hidden="true" />}
                onClick={() => onCreateSub(currentFolder)}
              >
                新建子文件夹
              </SecondaryButton>
              <SecondaryButton
                size="sm"
                className="justify-start px-2"
                icon={<Pencil size={13} aria-hidden="true" />}
                onClick={() => onRename(currentFolder)}
              >
                重命名
              </SecondaryButton>
              <SecondaryButton
                size="sm"
                className="justify-start px-2"
                icon={<FolderInput size={13} aria-hidden="true" />}
                onClick={() => onMove(currentFolder)}
              >
                移动
              </SecondaryButton>
              <SecondaryButton
                size="sm"
                className="justify-start px-2 text-critical hover:border-critical/40 hover:text-critical"
                icon={<Trash2 size={13} aria-hidden="true" />}
                onClick={() => onDelete(currentFolder)}
              >
                删除
              </SecondaryButton>
            </div>
          </>
        ) : (
          <div className="text-[11px] leading-5 text-tertiary">选择一个文件夹后，可新建子文件夹、重命名、移动或删除。</div>
        )}
      </div>
    </InfoCard>
  )
}