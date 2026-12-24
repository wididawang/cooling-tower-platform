import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Trash2
} from 'lucide-react'
import type {
  ConfigurationBoundFolder,
  ConfigurationLibraryContext,
  ConfigurationLibraryFile,
  LibraryFolderSummary
} from '@shared/types'
import Modal from '@renderer/components/Modal'
import { DataTable, EmptyState, LoadingState, PrimaryButton, SecondaryButton } from '@renderer/components/v4'
import type { DataTableColumn } from '@renderer/components/v4'
import { formatBytes } from '@renderer/utils/format'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { ParseStatusBadge } from '@features/library/ui/FileListPanel'
import { buildFolderTree } from '@features/library/ui/libraryTree'
import type { FolderTreeNode } from '@features/library/ui/libraryTree'

export interface ConfigurationLibraryPanelProps {
  configurationId: string
  configurationName: string
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function folderPathOf(folders: LibraryFolderSummary[], folderId: string): string {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const names: string[] = []
  const seen = new Set<string>()
  let current = byId.get(folderId)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    names.unshift(current.name)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return names.join(' / ') || folderId
}

/**
 * 工程配置详情 →「关联资料库」页签：
 * - 关联关系只使用 tower_configurations.id 作为 project_library_bindings.project_id；
 * - 所有读写经 preload → IPC → main → libraryService/libraryRepo；
 * - 文件夹选择器读取资料库真实目录树；保存前展示本次新增与移除，保存失败保留原关联。
 */
export default function ConfigurationLibraryPanel({
  configurationId,
  configurationName
}: ConfigurationLibraryPanelProps): JSX.Element {
  const navigate = useNavigate()
  const [context, setContext] = useState<ConfigurationLibraryContext | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectorOpen, setSelectorOpen] = useState(false)
  const [folders, setFolders] = useState<LibraryFolderSummary[]>([])
  const [foldersLoading, setFoldersLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [saveBusy, setSaveBusy] = useState(false)
  const [removeBusyId, setRemoveBusyId] = useState<string | null>(null)
  const [updateBusyId, setUpdateBusyId] = useState<string | null>(null)

  const loadContext = useCallback(async (): Promise<void> => {
    try {
      const res = await window.api.library.configurationLibraryContext(configurationId)
      if (!res.ok) {
        setError(res.error)
        return
      }
      setContext(res.data)
      setError(null)
    } catch (caught) {
      setError(errorMessage(caught, '读取配置关联资料失败'))
    } finally {
      setLoading(false)
    }
  }, [configurationId])

  useEffect(() => {
    setContext(null)
    setLoading(true)
    setError(null)
    void loadContext()
  }, [loadContext])

  const refresh = async (): Promise<void> => {
    if (refreshing || loading) return
    setRefreshing(true)
    try {
      await loadContext()
    } finally {
      setRefreshing(false)
    }
  }

  const openSelector = async (): Promise<void> => {
    if (foldersLoading) return
    setFoldersLoading(true)
    try {
      const res = await window.api.library.listFolders()
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const currentActiveIds = (context?.bindings ?? []).filter((binding) => !binding.folderDeleted).map((binding) => binding.folderId)
      setFolders(res.data)
      setSelectedIds(new Set(currentActiveIds))
      setExpandedIds(new Set(res.data.map((folder) => folder.id)))
      setSelectorOpen(true)
    } catch (caught) {
      toastError(errorMessage(caught, '读取资料库目录失败'))
    } finally {
      setFoldersLoading(false)
    }
  }

  const toggleFolderSelected = (folderId: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const toggleExpanded = (folderId: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const tree = useMemo(() => buildFolderTree(folders), [folders])

  const changes = useMemo(() => {
    const activeBaseline = new Map(
      (context?.bindings ?? []).filter((binding) => !binding.folderDeleted).map((binding) => [binding.folderId, binding])
    )
    const added = [...selectedIds]
      .filter((folderId) => !activeBaseline.has(folderId))
      .map((folderId) => folderPathOf(folders, folderId))
    const removedBindings = (context?.bindings ?? []).filter(
      (binding) => binding.folderDeleted || !selectedIds.has(binding.folderId)
    )
    const removed = removedBindings.map((binding) =>
      binding.folderDeleted ? `${binding.folderName}（目录已删除）` : binding.folderPath || binding.folderName
    )
    return { added, removed, hasChanges: added.length > 0 || removed.length > 0 }
  }, [context, folders, selectedIds])

  const saveSelection = async (): Promise<void> => {
    if (saveBusy) return
    if (!changes.hasChanges) {
      setSelectorOpen(false)
      return
    }
    setSaveBusy(true)
    try {
      const includeSubfoldersByFolder: Record<string, boolean> = {}
      for (const binding of context?.bindings ?? []) {
        if (!binding.folderDeleted) includeSubfoldersByFolder[binding.folderId] = binding.includeSubfolders
      }
      const res = await window.api.library.saveConfigurationBindings({
        configurationId,
        folderIds: [...selectedIds],
        includeSubfoldersByFolder
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setSelectorOpen(false)
      const pieces: string[] = []
      if (changes.added.length > 0) pieces.push(`新增 ${changes.added.length} 个`)
      if (changes.removed.length > 0) pieces.push(`移除 ${changes.removed.length} 个`)
      toastSuccess(`关联资料库已保存${pieces.length > 0 ? `（${pieces.join('，')}）` : ''}`)
      await loadContext()
    } catch (caught) {
      toastError(errorMessage(caught, '保存关联资料库失败'))
    } finally {
      setSaveBusy(false)
    }
  }

  const removeBinding = async (binding: ConfigurationBoundFolder): Promise<void> => {
    if (removeBusyId) return
    const confirmed = await askConfirm({
      title: `移除与「${binding.folderName}」的关联？`,
      description: '只移除当前配置与这个资料库文件夹的关联，不删除文件夹、资料和磁盘上的受管文件。',
      confirmLabel: '移除关联'
    })
    if (!confirmed) return
    setRemoveBusyId(binding.folderId)
    try {
      const res = await window.api.library.removeConfigurationBinding({
        configurationId,
        folderId: binding.folderId
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      toastSuccess('已移除关联')
      await loadContext()
    } catch (caught) {
      toastError(errorMessage(caught, '移除关联失败'))
    } finally {
      setRemoveBusyId(null)
    }
  }

  const toggleIncludeSubfolders = async (binding: ConfigurationBoundFolder, next: boolean): Promise<void> => {
    if (updateBusyId) return
    setUpdateBusyId(binding.folderId)
    try {
      const res = await window.api.library.updateConfigurationBinding({
        configurationId,
        folderId: binding.folderId,
        includeSubfolders: next
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      toastSuccess(next ? `「${binding.folderName}」已设为包含子目录` : `「${binding.folderName}」已设为仅读取当前文件夹`)
      await loadContext()
    } catch (caught) {
      toastError(errorMessage(caught, '更新关联设置失败'))
    } finally {
      setUpdateBusyId(null)
    }
  }

  const fileColumns: DataTableColumn<ConfigurationLibraryFile>[] = [
    {
      key: 'name',
      title: '文件名称',
      render: (file) => (
        <span className="block min-w-0">
          <span className="block max-w-[160px] truncate text-[12px] font-medium text-primary" title={file.name}>
            {file.name}
          </span>
          <span className="mt-0.5 block max-w-[160px] truncate text-[10.5px] text-tertiary">
            {file.extension ? file.extension.toUpperCase() : '—'} · {formatBytes(file.fileSize)} · V{file.versionNumber}
          </span>
        </span>
      )
    },
    {
      key: 'folder',
      title: '所在文件夹',
      render: (file) => (
        <span className="block max-w-[110px] truncate text-[11.5px] text-secondary" title={file.folderPath}>
          {file.folderPath}
        </span>
      )
    },
    {
      key: 'parse',
      title: '解析状态',
      width: 84,
      render: (file) => (
        <span title={file.parseError ?? (file.contentAvailable ? '解析文本可读取' : undefined)}>
          <ParseStatusBadge status={file.parseStatus} />
        </span>
      )
    }
  ]

  const renderTreeNode = (node: FolderTreeNode, depth: number): JSX.Element => {
    const hasChildren = node.children.length > 0
    const expanded = expandedIds.has(node.id)
    const checked = selectedIds.has(node.id)
    return (
      <div key={node.id}>
        <div
          className="flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 hover:bg-surface2/50"
          style={{ paddingLeft: 6 + depth * 18 }}
        >
          <button
            type="button"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-tertiary hover:bg-surface2 hover:text-primary disabled:opacity-30"
            aria-label={hasChildren ? (expanded ? `折叠 ${node.name}` : `展开 ${node.name}`) : undefined}
            disabled={!hasChildren}
            onClick={() => toggleExpanded(node.id)}
          >
            {hasChildren ? (
              expanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />
            ) : (
              <span className="inline-block h-3 w-3" />
            )}
          </button>
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={checked}
              style={{ accentColor: '#1677ff' }}
              onChange={() => toggleFolderSelected(node.id)}
            />
            <Folder size={14} className="shrink-0 text-brand" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-primary" title={folderPathOf(folders, node.id)}>
              {node.name}
            </span>
            <span className="shrink-0 text-[10.5px] text-tertiary">{node.totalFileCount} 个资料</span>
          </label>
        </div>
        {hasChildren && expanded ? node.children.map((child) => renderTreeNode(child, depth + 1)) : null}
      </div>
    )
  }

  const bindings = context?.bindings ?? []
  const files = context?.files ?? []
  const skipped = context?.skippedFiles ?? []

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-primary">关联资料库</div>
          <div className="mt-0.5 text-[11.5px] leading-5 text-tertiary">
            为配置「{configurationName}」关联资料库文件夹；默认包含子目录，可在每个文件夹上切换为仅读取直属资料；不复制、不修改原始文件。
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <SecondaryButton
            size="sm"
            icon={<RefreshCw size={12} aria-hidden="true" />}
            disabled={loading || refreshing}
            onClick={() => void refresh()}
          >
            {refreshing ? '刷新中…' : '刷新'}
          </SecondaryButton>
          <PrimaryButton
            size="sm"
            icon={<FolderPlus size={13} aria-hidden="true" />}
            disabled={loading || Boolean(error) || foldersLoading}
            onClick={() => void openSelector()}
          >
            {foldersLoading ? '读取目录…' : '添加文件夹'}
          </PrimaryButton>
        </div>
      </div>

      {loading && !context ? (
        <LoadingState variant="skeleton" rows={3} />
      ) : error ? (
        <div className="v4-notice v4-notice-error" role="alert">
          读取关联资料失败：{error}
          <div className="mt-2">
            <SecondaryButton size="sm" onClick={() => void refresh()}>
              重试
            </SecondaryButton>
          </div>
        </div>
      ) : bindings.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-line px-3 py-5">
          <EmptyState
            icon={<FolderOpen size={20} />}
            title="该配置暂未关联资料库文件夹"
            description="点击「添加文件夹」从资料库真实目录树中选择；关联后默认读取文件夹及其子目录中的有效资料。"
            action={
              <SecondaryButton size="sm" icon={<FolderPlus size={13} aria-hidden="true" />} onClick={() => void openSelector()}>
                添加文件夹
              </SecondaryButton>
            }
          />
        </div>
      ) : (
        <div className="space-y-2">
          {bindings.map((binding) => (
            <div key={binding.id} className="rounded-[10px] border border-line bg-surface2/35 p-2.5">
              <div className="flex min-w-0 items-start gap-2">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-soft text-brand">
                  <FolderOpen size={15} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="max-w-[170px] truncate text-[12.5px] font-medium text-primary" title={binding.folderName}>
                      {binding.folderName}
                    </span>
                    {binding.folderDeleted ? (
                      <span className="inline-flex items-center rounded-md border border-red-400/30 bg-red-400/10 px-1.5 py-0.5 text-[10.5px] text-red-300">
                        目录已删除
                      </span>
                    ) : (
                      <label
                        className="inline-flex cursor-pointer items-center gap-1 text-[10.5px] text-secondary"
                        title="勾选后读取该文件夹及所有子目录；取消勾选只读取该文件夹直属资料"
                      >
                        <input
                          type="checkbox"
                          checked={binding.includeSubfolders}
                          disabled={updateBusyId !== null}
                          onChange={(event) => void toggleIncludeSubfolders(binding, event.target.checked)}
                          style={{ accentColor: '#1677ff' }}
                        />
                        <span>{binding.includeSubfolders ? '含子目录' : '仅当前文件夹'}</span>
                      </label>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-tertiary" title={binding.folderPath}>
                    {binding.folderPath}
                  </div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2">
                <span className={`text-[11px] ${binding.folderDeleted ? 'text-amber-200' : 'text-secondary'}`}>
                  {binding.folderDeleted ? '失效关联，不读取其中资料' : `有效资料 ${binding.activeFileCount} 个`}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!binding.folderDeleted ? (
                    <SecondaryButton
                      size="sm"
                      icon={<ExternalLink size={12} aria-hidden="true" />}
                      onClick={() => navigate(`/library?folder=${encodeURIComponent(binding.folderId)}`)}
                    >
                      进入目录
                    </SecondaryButton>
                  ) : null}
                  <SecondaryButton
                    size="sm"
                    icon={<Trash2 size={12} aria-hidden="true" />}
                    disabled={removeBusyId === binding.folderId}
                    onClick={() => void removeBinding(binding)}
                  >
                    {removeBusyId === binding.folderId ? '移除中…' : '移除'}
                  </SecondaryButton>
                </div>
              </div>
              {binding.folderDeleted ? (
                <div className="mt-1.5 text-[11px] leading-4 text-amber-200">
                  关联的文件夹已被删除，不再把其中资料作为有效资料返回，请移除该关联。
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {!loading && !error ? (
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="v4-subhead">关联资料（{files.length} 个有效文件）</span>
            <span className="text-[10.5px] text-tertiary">按各关联文件夹设置读取，已排除软删除与失效版本</span>
          </div>
          {skipped.length > 0 ? (
            <div className="v4-notice v4-notice-warning mb-2 text-[11.5px] leading-5">
              有 {skipped.length} 个资料受管文件缺失或大小异常，未计入有效资料：
              {skipped.slice(0, 3).map((item) => item.name).join('、')}
              {skipped.length > 3 ? ' 等' : ''}
            </div>
          ) : null}
          {files.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-[12px] text-tertiary">
              {bindings.length === 0 ? '关联文件夹后，这里会显示配置可读取的全部有效资料。' : '当前关联范围内暂无有效资料；新建子目录或导入文件后会自动纳入。'}
            </div>
          ) : (
            <div className="overflow-hidden rounded-[10px] border border-line">
              <DataTable
                columns={fileColumns}
                rows={files}
                rowKey={(file) => file.fileId}
                density="compact"
                maxHeight={260}
                ariaLabel="配置关联资料"
              />
            </div>
          )}
        </div>
      ) : null}

      {createPortal(
        <Modal
          open={selectorOpen}
          title={`关联资料库文件夹 — ${configurationName}`}
          width={620}
          onClose={() => {
            if (!saveBusy) setSelectorOpen(false)
          }}
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 text-[11.5px] leading-5 text-tertiary">
                {!changes.hasChanges ? (
                  <span>关联没有变化</span>
                ) : (
                  <div className="space-y-0.5">
                    {changes.added.length > 0 ? (
                      <div className="break-words text-emerald-300">
                        本次新增 {changes.added.length} 个：{changes.added.join('、')}
                      </div>
                    ) : null}
                    {changes.removed.length > 0 ? (
                      <div className="break-words text-amber-200">
                        本次移除 {changes.removed.length} 个：{changes.removed.join('、')}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <SecondaryButton disabled={saveBusy} onClick={() => setSelectorOpen(false)}>
                  取消
                </SecondaryButton>
                <PrimaryButton loading={saveBusy} disabled={!changes.hasChanges} onClick={() => void saveSelection()}>
                  保存关联
                </PrimaryButton>
              </div>
            </div>
          }
        >
          <div className="mb-2 text-[11.5px] leading-5 text-tertiary">
            勾选要关联的资料库文件夹（支持多级目录）；已关联的文件夹默认选中，取消勾选即从本次关联中移除。保存时整体提交，失败不会改动原有关系。
          </div>
          <div className="max-h-[360px] overflow-y-auto rounded-[10px] border border-line bg-surface2/25 p-1.5">
            {folders.length === 0 ? (
              <div className="px-3 py-5 text-center text-[12px] text-tertiary">
                资料库还没有文件夹，请先到「资料库」新建文件夹并导入资料。
              </div>
            ) : (
              tree.map((node) => renderTreeNode(node, 0))
            )}
          </div>
        </Modal>,
        document.body
      )}
    </div>
  )
}