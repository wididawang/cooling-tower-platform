import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, FolderInput, FolderPlus, Loader2, Upload, X } from 'lucide-react'
import type {
  LibraryFile,
  LibraryFilePreview,
  LibraryFileVersion,
  LibraryFolderImportPlan,
  LibraryFolderImportSkipped,
  LibraryFolderSummary,
  LibraryImportJob,
  LibraryImportJobFailedItem,
  LibrarySearchItem,
  LibrarySearchOrder,
  LibrarySearchResult,
  LibrarySearchScope,
  LibrarySearchSort
} from '@shared/types'
import Modal from '@renderer/components/Modal'
import { InfoCard, PageContainer, PageTitle, PrimaryButton, SecondaryButton, SelectInput } from '@renderer/components/v4'
import type { SelectOption } from '@renderer/components/v4'
import { askConfirm } from '@renderer/store/confirmStore'
import { LibraryTabs } from '@renderer/components/LibraryTabs'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { FileDetailPanel } from './FileDetailPanel'
import { FileListPanel } from './FileListPanel'
import type { FileAction, LibraryCrumb } from './FileListPanel'
import { FolderTree } from './FolderTree'
import { getFolderPath } from './libraryTree'

type FolderDialogMode = 'create' | 'sub' | 'rename'

interface FolderDialogState {
  mode: FolderDialogMode
  title: string
  parentId: string | null
  folderId?: string
}

interface MoveDialogState {
  folder: LibraryFolderSummary
  targetParentId: string
}

type ImportTaskStatus = 'queued' | 'importing' | 'done' | 'error' | 'cancelled'

interface ImportTask {
  id: string
  sourcePath: string
  name: string
  folderId: string
  folderName: string
  status: ImportTaskStatus
  message: string | null
  /** 整夹导入任务所属批次（单文件/拖拽导入为空） */
  batchId?: string
}

interface FolderImportSummary {
  rootName: string
  totalFolders: number
  totalFiles: number
  skipped: LibraryFolderImportSkipped[]
}

interface RenameFileDialogState {
  file: LibraryFile
  name: string
}

interface TransferFileDialogState {
  mode: 'move' | 'copy'
  file: LibraryFile
  targetFolderId: string
}

const PAGE_SIZE = 50

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

function baseNameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  return base || filePath
}

function taskId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/**
 * 资料库页面（第 9.2 阶段）：
 * - 左侧独立“资料库”一级菜单进入；左侧文件夹树 + 右侧资料管理区 + 右侧文件详情/预览；
 * - 文件夹多级创建、重命名、移动、软删除；单文件/多文件/拖拽导入 + 整个文件夹递归导入（保留层级）；
 * - 统一检索接口 searchLibrary：文件名 / 文件夹 / 元数据 / 已解析正文（FTS5），
 *   支持当前文件夹 / 当前文件夹及子文件夹 / 全部资料库三档范围、类型筛选、排序、分页、命中来源与摘要；
 * - 所有文件本体保存在客户端受管存储目录（getDataDir()/library），不依赖原始文件路径。
 */
export default function LibraryPage(): JSX.Element {
  const [searchParams] = useSearchParams()
  const folderParam = searchParams.get('folder')
  const [folders, setFolders] = useState<LibraryFolderSummary[]>([])
  const [result, setResult] = useState<LibrarySearchResult | null>(null)
  const [items, setItems] = useState<LibrarySearchItem[]>([])
  const [view, setView] = useState<'browse' | 'recent'>('browse')
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null)
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null)
  const [detailFile, setDetailFile] = useState<LibraryFile | null>(null)
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [folderLoading, setFolderLoading] = useState(true)
  const [fileLoading, setFileLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const [keyword, setKeyword] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [searchScope, setSearchScope] = useState<LibrarySearchScope>('all')
  const [sort, setSort] = useState<LibrarySearchSort | null>(null)
  const [order, setOrder] = useState<LibrarySearchOrder | null>(null)
  const [page, setPage] = useState(1)
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list')
  const [rebuildingIndex, setRebuildingIndex] = useState(false)

  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null)
  const [folderName, setFolderName] = useState('')
  const [moveDialog, setMoveDialog] = useState<MoveDialogState | null>(null)
  const [renameFileDialog, setRenameFileDialog] = useState<RenameFileDialogState | null>(null)
  const [transferFileDialog, setTransferFileDialog] = useState<TransferFileDialogState | null>(null)
  const [folderImportPlan, setFolderImportPlan] = useState<LibraryFolderImportPlan | null>(null)
  const [folderImportSummary, setFolderImportSummary] = useState<FolderImportSummary | null>(null)
  const [folderImportBusy, setFolderImportBusy] = useState(false)
  const [importJobs, setImportJobs] = useState<LibraryImportJob[]>([])
  const [jobBusy, setJobBusy] = useState(false)
  const [hiddenJobId, setHiddenJobId] = useState<string | null>(null)
  const [failedItemsByJob, setFailedItemsByJob] = useState<Record<string, LibraryImportJobFailedItem[]>>({})

  const [preview, setPreview] = useState<LibraryFilePreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [versions, setVersions] = useState<LibraryFileVersion[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [detailNonce, setDetailNonce] = useState(0)

  const [importTasks, setImportTasks] = useState<ImportTask[]>([])
  const [dragActive, setDragActive] = useState(false)

  const fileReqRef = useRef(0)
  const previewReqRef = useRef(0)
  const versionsReqRef = useRef(0)
  const initialLoadedRef = useRef(false)
  const selectedFileIdRef = useRef<string | null>(null)
  const tasksRef = useRef<ImportTask[]>([])
  const importRunningRef = useRef(false)
  const dragDepthRef = useRef(0)
  const jobRefreshCountRef = useRef(0)

  const effectiveSort: LibrarySearchSort = sort ?? (view === 'recent' ? 'created' : 'name')
  const effectiveOrder: LibrarySearchOrder = order ?? (effectiveSort === 'name' ? 'asc' : 'desc')

  const currentFolder = useMemo(
    () => (selectedFolderId ? folders.find((folder) => folder.id === selectedFolderId) ?? null : null),
    [folders, selectedFolderId]
  )
  const selectedFile = useMemo(
    () => (selectedFileId ? (detailFile && detailFile.id === selectedFileId ? detailFile : null) : null),
    [detailFile, selectedFileId]
  )
  const totalLibraryFiles = useMemo(
    () => folders.reduce((sum, folder) => sum + folder.directFileCount, 0),
    [folders]
  )
  const breadcrumb = useMemo<LibraryCrumb[]>(() => {
    if (view === 'recent') return [{ id: null, name: '资料库' }, { id: null, name: '最近添加' }]
    const path = getFolderPath(folders, selectedFolderId)
    return [{ id: null, name: '资料库' }, ...path.map((folder) => ({ id: folder.id, name: folder.name }))]
  }, [folders, selectedFolderId, view])
  const typeOptions = useMemo<SelectOption[]>(() => {
    const options: SelectOption[] = [{ value: 'all', label: '全部类型' }]
    for (const facet of result?.facets ?? []) {
      const key = facet.extension ?? '__none__'
      options.push({
        value: key,
        label: key === '__none__' ? `其他（${facet.count}）` : `${key.toUpperCase()}（${facet.count}）`
      })
    }
    return options
  }, [result])
  const moveFolderOptions = useMemo<SelectOption[]>(() => {
    if (!moveDialog) return []
    const excluded = new Set<string>()
    const stack = [moveDialog.folder.id]
    while (stack.length > 0) {
      const id = stack.pop() as string
      if (excluded.has(id)) continue
      excluded.add(id)
      for (const folder of folders) if (folder.parentId === id) stack.push(folder.id)
    }
    const options: SelectOption[] = [{ value: '', label: '顶层（无上级文件夹）' }]
    for (const folder of folders) {
      if (excluded.has(folder.id)) continue
      const label = getFolderPath(folders, folder.id)
        .map((item) => item.name)
        .join(' / ')
      options.push({ value: folder.id, label: label || folder.name })
    }
    return options
  }, [moveDialog, folders])
  const transferFolderOptions = useMemo<SelectOption[]>(() => {
    return folders.map((folder) => ({
      value: folder.id,
      label: getFolderPath(folders, folder.id)
        .map((item) => item.name)
        .join(' / ') || folder.name
    }))
  }, [folders])

  useEffect(() => {
    selectedFileIdRef.current = selectedFileId
  }, [selectedFileId])

  // 当前类型筛选在范围切换后不存在时回到全部类型
  useEffect(() => {
    if (fileLoading || !result) return
    if (typeFilter !== 'all' && !result.facets.some((facet) => (facet.extension ?? '__none__') === typeFilter)) {
      setTypeFilter('all')
      setPage(1)
    }
  }, [typeFilter, result, fileLoading])

  const reloadFolders = useCallback(async (): Promise<LibraryFolderSummary[] | null> => {
    try {
      const res = await window.api.library.listFolders()
      if (!res.ok) {
        setError(res.error)
        toastError(res.error)
        return null
      }
      setFolders(res.data)
      setSelectedFolderId((prev) => {
        if (prev === null) return null
        if (res.data.some((folder) => folder.id === prev)) return prev
        return null
      })
      return res.data
    } catch (caught) {
      const message = errorMessage(caught, '读取资料库文件夹失败')
      setError(message)
      toastError(message)
      return null
    }
  }, [])

  useEffect(() => {
    if (initialLoadedRef.current) return
    initialLoadedRef.current = true
    let cancelled = false
    void (async () => {
      setFolderLoading(true)
      try {
        const res = await window.api.library.listFolders()
        if (cancelled) return
        if (!res.ok) {
          setError(res.error)
          toastError(res.error)
          setFolderLoading(false)
          setFileLoading(false)
          return
        }
        setFolders(res.data)
        const paramFolder = folderParam && res.data.some((folder) => folder.id === folderParam) ? folderParam : null
        setExpandedIds(new Set(res.data.map((folder) => folder.id)))
        setSelectedFolderId(paramFolder)
        setView('browse')
        // 默认进入全部资料库范围；通过 ?folder= 进入指定文件夹时限定当前文件夹
        setSearchScope(paramFolder ? 'folder' : 'all')
        setFolderLoading(false)
      } catch (caught) {
        if (!cancelled) {
          const message = errorMessage(caught, '读取资料库文件夹失败')
          setError(message)
          toastError(message)
          setFolderLoading(false)
          setFileLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [folderParam])

  // 数据库统一检索：浏览 / 最近添加 + 三档范围 + 关键词（名称/文件夹/元数据/正文）+ 类型 + 排序 + 分页
  useEffect(() => {
    if (folderLoading) return
    const seq = ++fileReqRef.current
    setFileLoading(true)
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await window.api.library.searchLibrary({
            view,
            folderId: view === 'recent' ? null : selectedFolderId,
            scope: view === 'recent' ? 'all' : selectedFolderId ? searchScope : 'all',
            keyword: keyword.trim(),
            extension: typeFilter,
            sort: effectiveSort,
            order: effectiveOrder,
            page,
            pageSize: PAGE_SIZE
          })
          if (seq !== fileReqRef.current) return
          if (!res.ok) {
            setItems([])
            setResult(null)
            setError(res.error)
            toastError(res.error)
            return
          }
          setResult(res.data)
          setItems(res.data.items)
          if (res.data.page !== page) setPage(res.data.page)
          setError(null)
        } catch (caught) {
          if (seq !== fileReqRef.current) return
          const message = errorMessage(caught, '检索资料库失败')
          setItems([])
          setResult(null)
          setError(message)
          toastError(message)
        } finally {
          if (seq === fileReqRef.current) setFileLoading(false)
        }
      })()
    }, 160)
    return () => window.clearTimeout(timer)
  }, [
    view,
    selectedFolderId,
    searchScope,
    keyword,
    typeFilter,
    effectiveSort,
    effectiveOrder,
    page,
    folderLoading,
    refreshTick
  ])

  // 详情文件跟随最新检索结果（当前页可见时保持同步）
  useEffect(() => {
    if (!selectedFileId) return
    const found = items.find((item) => item.file.id === selectedFileId)
    if (found) setDetailFile(found.file)
  }, [items, selectedFileId])

  // 解析事件：实时更新列表中的解析状态，并刷新当前选中文件的预览
  useEffect(() => {
    return window.api.library.onParseUpdated((event) => {
      setItems((prev) =>
        prev.map((item) =>
          item.file.id === event.fileId
            ? { ...item, file: { ...item.file, parseStatus: event.status, parseError: event.error ?? null } }
            : item
        )
      )
      setDetailFile((prev) =>
        prev && prev.id === event.fileId ? { ...prev, parseStatus: event.status, parseError: event.error ?? null } : prev
      )
      if (selectedFileIdRef.current === event.fileId) {
        setDetailNonce((value) => value + 1)
      }
    })
  }, [])

  // 当前文件预览
  useEffect(() => {
    if (!selectedFileId) {
      setPreview(null)
      setPreviewError(null)
      setPreviewLoading(false)
      return
    }
    const fileId = selectedFileId
    const seq = ++previewReqRef.current
    setPreviewLoading(true)
    setPreviewError(null)
    void (async () => {
      try {
        const res = await window.api.library.getPreview(fileId)
        if (seq !== previewReqRef.current) return
        if (!res.ok) {
          setPreview(null)
          setPreviewError(res.error)
          return
        }
        setPreview(res.data)
      } catch (caught) {
        if (seq === previewReqRef.current) {
          setPreview(null)
          setPreviewError(errorMessage(caught, '读取文件预览失败'))
        }
      } finally {
        if (seq === previewReqRef.current) setPreviewLoading(false)
      }
    })()
    return () => {
      previewReqRef.current += 1
    }
  }, [selectedFileId, selectedFile?.parseStatus, selectedFile?.updatedAt, detailNonce])

  // 版本记录
  useEffect(() => {
    if (!selectedFileId) {
      setVersions([])
      setVersionsLoading(false)
      return
    }
    const fileId = selectedFileId
    const seq = ++versionsReqRef.current
    setVersionsLoading(true)
    void (async () => {
      try {
        const res = await window.api.library.listVersions(fileId)
        if (seq !== versionsReqRef.current) return
        if (res.ok) setVersions(res.data)
        else setVersions([])
      } catch {
        if (seq === versionsReqRef.current) setVersions([])
      } finally {
        if (seq === versionsReqRef.current) setVersionsLoading(false)
      }
    })()
    return () => {
      versionsReqRef.current += 1
    }
  }, [selectedFileId, selectedFile?.updatedAt, detailNonce])

  const bumpRefresh = useCallback((): void => {
    setRefreshTick((value) => value + 1)
  }, [])

  // ===== 第 11 阶段：整夹导入任务（主进程后台执行，可暂停/继续/重试失败项）=====
  const refreshImportJobs = useCallback(async (): Promise<void> => {
    try {
      const res = await window.api.library.listImportJobs({ limit: 5 })
      if (res.ok) setImportJobs(res.data)
    } catch {
      /* 读取导入任务失败不影响资料库主流程 */
    }
  }, [])

  const upsertImportJob = useCallback((job: LibraryImportJob): void => {
    setImportJobs((prev) => [job, ...prev.filter((item) => item.id !== job.id)].slice(0, 5))
  }, [])

  useEffect(() => {
    void refreshImportJobs()
    return window.api.library.onImportJobUpdated((job) => {
      upsertImportJob(job)
      if (job.status === 'completed' || job.status === 'paused') {
        jobRefreshCountRef.current = job.importedCount
        void reloadFolders()
        bumpRefresh()
        if (job.status === 'completed') {
          if (job.failedCount > 0) {
            toastError(`整夹导入完成：成功 ${job.importedCount} 个，失败 ${job.failedCount} 个（可点「重试失败项」）`)
          } else {
            toastSuccess(
              `整夹导入完成：成功 ${job.importedCount} 个${job.duplicateCount > 0 ? `（其中内容重复 ${job.duplicateCount} 个）` : ''}`
            )
          }
        }
      } else if (job.status === 'running' && job.importedCount - jobRefreshCountRef.current >= 200) {
        jobRefreshCountRef.current = job.importedCount
        void reloadFolders()
        bumpRefresh()
      }
    })
  }, [refreshImportJobs, upsertImportJob, reloadFolders, bumpRefresh])

  const startImportJob = async (jobId: string): Promise<void> => {
    if (jobBusy) return
    setJobBusy(true)
    try {
      const res = await window.api.library.startImportJob(jobId)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      upsertImportJob(res.data)
    } finally {
      setJobBusy(false)
    }
  }

  const pauseImportJob = async (jobId: string): Promise<void> => {
    if (jobBusy) return
    setJobBusy(true)
    try {
      const res = await window.api.library.pauseImportJob(jobId)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      upsertImportJob(res.data)
      toastSuccess(`已暂停：已导入 ${res.data.importedCount} / ${res.data.totalFiles}，剩余 ${res.data.pendingCount} 个`)
    } finally {
      setJobBusy(false)
    }
  }

  const retryFailedImportJob = async (jobId: string): Promise<void> => {
    if (jobBusy) return
    setJobBusy(true)
    try {
      const res = await window.api.library.retryFailedImportItems(jobId)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      upsertImportJob(res.data)
      setFailedItemsByJob((prev) => ({ ...prev, [jobId]: [] }))
      toastSuccess(res.data.status === 'running' ? '已重新开始重试失败项' : '没有需要重试的失败项')
    } finally {
      setJobBusy(false)
    }
  }

  const loadJobFailedItems = async (jobId: string): Promise<void> => {
    try {
      const res = await window.api.library.getImportJobDetail(jobId)
      if (res.ok) setFailedItemsByJob((prev) => ({ ...prev, [jobId]: res.data.failedItems }))
    } catch {
      /* ignore */
    }
  }

  const refreshAll = useCallback(
    async (preferFolderId?: string | null): Promise<void> => {
      const list = await reloadFolders()
      if (!list) return
      if (preferFolderId !== undefined) {
        setView('browse')
        setSelectedFolderId(preferFolderId && list.some((folder) => folder.id === preferFolderId) ? preferFolderId : null)
        setSearchScope(preferFolderId ? 'folder' : 'all')
        setPage(1)
      }
      bumpRefresh()
    },
    [reloadFolders, bumpRefresh]
  )

  const selectFolder = (folderId: string | null): void => {
    if (view === 'browse' && folderId === selectedFolderId) return
    setView('browse')
    setSelectedFolderId(folderId)
    setSelectedFileId(null)
    setDetailFile(null)
    setKeyword('')
    setTypeFilter('all')
    setPage(1)
    setSort(null)
    setOrder(null)
    setSearchScope(folderId ? 'folder' : 'all')
    if (folderId) {
      const ancestors = getFolderPath(folders, folderId)
        .slice(0, -1)
        .map((folder) => folder.id)
      setExpandedIds((prev) => new Set([...prev, ...ancestors, folderId]))
    }
  }

  const selectRecent = (): void => {
    if (view === 'recent') return
    setView('recent')
    setSelectedFolderId(null)
    setSelectedFileId(null)
    setDetailFile(null)
    setKeyword('')
    setTypeFilter('all')
    setPage(1)
    setSort(null)
    setOrder(null)
    setSearchScope('all')
  }

  const toggleExpanded = (folderId: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  const refresh = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await refreshAll()
    } finally {
      setRefreshing(false)
    }
  }

  const openCreateRoot = (): void => {
    setFolderName('')
    setFolderDialog({ mode: 'create', title: '新建文件夹', parentId: null })
  }

  const openCreateSub = (folder: LibraryFolderSummary): void => {
    setFolderName('')
    setFolderDialog({ mode: 'sub', title: `在「${folder.name}」下新建子文件夹`, parentId: folder.id })
  }

  const openRenameFolder = (folder: LibraryFolderSummary): void => {
    setFolderName(folder.name)
    setFolderDialog({ mode: 'rename', title: `重命名文件夹「${folder.name}」`, parentId: folder.parentId, folderId: folder.id })
  }

  const submitFolderDialog = async (): Promise<void> => {
    if (!folderDialog || busy) return
    const name = folderName.trim()
    if (!name) {
      toastError('文件夹名称不能为空')
      return
    }
    setBusy(true)
    try {
      if (folderDialog.mode === 'create' || folderDialog.mode === 'sub') {
        const response = await window.api.library.createFolder({
          name,
          parentId: folderDialog.mode === 'sub' ? folderDialog.parentId : null
        })
        if (!response.ok) {
          toastError(response.error)
          return
        }
        setFolderDialog(null)
        toastSuccess(folderDialog.mode === 'sub' ? '子文件夹已创建' : '文件夹已创建')
        const list = await reloadFolders()
        if (list) {
          setView('browse')
          setSelectedFolderId(response.data.id)
          setSearchScope('folder')
          setSelectedFileId(null)
          setDetailFile(null)
          setKeyword('')
          setTypeFilter('all')
          setPage(1)
          if (folderDialog.parentId) {
            setExpandedIds((prev) => new Set([...prev, folderDialog.parentId as string, response.data.id]))
          }
        }
        bumpRefresh()
      } else {
        const folderId = folderDialog.folderId
        if (!folderId) return
        const response = await window.api.library.renameFolder({ folderId, name })
        if (!response.ok) {
          toastError(response.error)
          return
        }
        setFolderDialog(null)
        toastSuccess('文件夹已重命名')
        await refreshAll(selectedFolderId)
      }
    } catch (caught) {
      toastError(errorMessage(caught, '保存文件夹失败'))
    } finally {
      setBusy(false)
    }
  }

  const confirmDeleteFolder = async (folder: LibraryFolderSummary): Promise<void> => {
    if (busy) return
    const count = folder.totalFileCount
    const confirmed = await askConfirm({
      level: 'danger',
      title: `删除文件夹「${folder.name}」？`,
      description:
        count > 0
          ? `该文件夹及其子文件夹内还有 ${count} 个资料。删除后这些资料会从资料库列表中移除（软删除记录），不会物理删除磁盘上的受管文件副本，也不会动用户的原始文件。`
          : '该文件夹为空，删除后会从目录树中移除（软删除记录）。',
      impact: count > 0 ? `包含资料数量：${count} 个。请确认不是误删。` : undefined,
      confirmLabel: count > 0 ? `确认删除（含 ${count} 个资料）` : '确认删除'
    })
    if (!confirmed) return
    setBusy(true)
    try {
      const response = await window.api.library.deleteFolder({ folderId: folder.id, confirmNonEmpty: count > 0 })
      if (!response.ok) {
        toastError(response.error)
        return
      }
      const parentId = folder.parentId && folders.some((item) => item.id === folder.parentId) ? folder.parentId : null
      setSelectedFileId(null)
      setDetailFile(null)
      toastSuccess(
        response.data.deletedFileCount > 0
          ? `已删除文件夹及 ${response.data.deletedFileCount} 个资料记录`
          : '文件夹已删除'
      )
      await refreshAll(parentId)
      setExpandedIds((prev) => new Set([...prev, ...(parentId ? [parentId] : [])]))
    } catch (caught) {
      toastError(errorMessage(caught, '删除文件夹失败'))
    } finally {
      setBusy(false)
    }
  }

  const openMoveFolder = (folder: LibraryFolderSummary): void => {
    setMoveDialog({ folder, targetParentId: folder.parentId ?? '' })
  }

  const submitMoveFolder = async (): Promise<void> => {
    if (!moveDialog || busy) return
    const targetParentId = moveDialog.targetParentId || null
    if ((moveDialog.folder.parentId ?? null) === targetParentId) {
      setMoveDialog(null)
      return
    }
    setBusy(true)
    try {
      const response = await window.api.library.moveFolder({ folderId: moveDialog.folder.id, parentId: targetParentId })
      if (!response.ok) {
        toastError(response.error)
        return
      }
      setMoveDialog(null)
      toastSuccess('文件夹已移动')
      await refreshAll(response.data.id)
    } catch (caught) {
      toastError(errorMessage(caught, '移动文件夹失败'))
    } finally {
      setBusy(false)
    }
  }

  const clearFilters = (): void => {
    setKeyword('')
    setTypeFilter('all')
    setPage(1)
    if (view === 'recent') {
      setView('browse')
      setSearchScope('all')
    }
  }

  // ===== 导入队列（单文件 / 多文件 / 拖拽 / 整夹）=====
  const mutateTasks = useCallback((updater: (prev: ImportTask[]) => ImportTask[]): void => {
    tasksRef.current = updater(tasksRef.current)
    setImportTasks(tasksRef.current)
  }, [])

  const runImportQueue = useCallback(async (): Promise<void> => {
    if (importRunningRef.current) return
    importRunningRef.current = true
    let successCount = 0
    let failureCount = 0
    try {
      while (true) {
        const next = tasksRef.current.find((task) => task.status === 'queued')
        if (!next) break
        mutateTasks((prev) => prev.map((task) => (task.id === next.id ? { ...task, status: 'importing', message: null } : task)))
        try {
          const res = await window.api.library.importFile({ folderId: next.folderId, sourcePath: next.sourcePath })
          if (!res.ok) {
            failureCount += 1
            mutateTasks((prev) => prev.map((task) => (task.id === next.id ? { ...task, status: 'error', message: res.error } : task)))
            continue
          }
          const imported = res.data
          successCount += 1
          const notes: string[] = []
          if (imported.renamed) notes.push(`目标文件夹已有同名文件，已自动保存为「${imported.finalName}」`)
          if (imported.duplicateOf.length > 0) {
            notes.push(`内容与已有文件相同（可能重复）：${imported.duplicateOf.map((item) => item.name).join('、')}`)
          }
          mutateTasks((prev) =>
            prev.map((task) =>
              task.id === next.id
                ? { ...task, name: imported.finalName, status: 'done', message: notes.length > 0 ? notes.join('；') : null }
                : task
            )
          )
          void reloadFolders()
          bumpRefresh()
        } catch (caught) {
          failureCount += 1
          mutateTasks((prev) =>
            prev.map((task) =>
              task.id === next.id ? { ...task, status: 'error', message: errorMessage(caught, '导入失败') } : task
            )
          )
        }
      }
    } finally {
      importRunningRef.current = false
    }
    if (successCount > 0 || failureCount > 0) {
      if (successCount > 0 && failureCount === 0) toastSuccess(`已导入 ${successCount} 个文件`)
      else if (successCount > 0) toastSuccess(`导入完成：成功 ${successCount} 个，失败 ${failureCount} 个`)
      else toastError(`导入失败 ${failureCount} 个文件，请查看导入记录中的失败原因`)
    }
  }, [mutateTasks, reloadFolders, bumpRefresh])

  const enqueueImports = useCallback(
    (paths: string[]): void => {
      if (!selectedFolderId) {
        toastError('请先在左侧选择要导入到的目标文件夹')
        return
      }
      if (paths.length === 0) return
      const folder = folders.find((item) => item.id === selectedFolderId)
      const folderName = folder?.name ?? '当前文件夹'
      const newTasks: ImportTask[] = paths.map((sourcePath) => ({
        id: taskId(),
        sourcePath,
        name: baseNameOf(sourcePath),
        folderId: selectedFolderId,
        folderName,
        status: 'queued',
        message: null
      }))
      mutateTasks((prev) => [...prev, ...newTasks])
      void runImportQueue()
    },
    [selectedFolderId, folders, mutateTasks, runImportQueue]
  )

  const openImportPicker = async (): Promise<void> => {
    if (!selectedFolderId) {
      toastError('请先在左侧选择要导入到的目标文件夹')
      return
    }
    try {
      const res = await window.api.library.pickImportFiles()
      if (!res.ok) {
        toastError(res.error)
        return
      }
      if (res.data.length > 0) enqueueImports(res.data)
    } catch (caught) {
      toastError(errorMessage(caught, '选择导入文件失败'))
    }
  }

  // ===== 整个文件夹递归导入 =====
  const openFolderImportPicker = async (): Promise<void> => {
    try {
      const res = await window.api.library.pickImportFolder()
      if (!res.ok) {
        toastError(res.error)
        return
      }
      if (!res.data) return
      if (res.data.totalFiles === 0 && res.data.skipped.length === 0) {
        toastError('所选文件夹里没有可导入的文件')
        return
      }
      setFolderImportPlan(res.data)
    } catch (caught) {
      toastError(errorMessage(caught, '选择导入文件夹失败'))
    }
  }

  const submitFolderImport = async (): Promise<void> => {
    if (!folderImportPlan || folderImportBusy) return
    const plan = folderImportPlan
    setFolderImportBusy(true)
    try {
      const created = await window.api.library.createImportJob({
        sourceRoot: plan.rootPath,
        targetParentId: selectedFolderId
      })
      if (!created.ok) {
        toastError(created.error)
        return
      }
      const { job, reused } = created.data
      setFolderImportPlan(null)
      upsertImportJob(job)
      if (reused) toastSuccess(`该目录已有导入任务，继续使用原任务（剩余 ${job.pendingCount} 个）`)
      if (job.rootFolderId) {
        setView('browse')
        setSelectedFolderId(job.rootFolderId)
        setSearchScope('folder')
        setSelectedFileId(null)
        setDetailFile(null)
        setKeyword('')
        setTypeFilter('all')
        setPage(1)
      }
      await reloadFolders()
      bumpRefresh()
      if (job.status !== 'completed') {
        const started = await window.api.library.startImportJob(job.id)
        if (!started.ok) {
          toastError(started.error)
          return
        }
        upsertImportJob(started.data)
      }
    } catch (caught) {
      toastError(errorMessage(caught, '整夹导入失败'))
      await reloadFolders()
    } finally {
      setFolderImportBusy(false)
    }
  }

  const cancelQueuedTask = (task: ImportTask): void => {
    if (task.status !== 'queued') return
    mutateTasks((prev) =>
      prev.map((item) => (item.id === task.id ? { ...item, status: 'cancelled', message: '已取消（尚未开始处理）' } : item))
    )
  }

  const cancelAllQueued = (): void => {
    const count = tasksRef.current.filter((task) => task.status === 'queued').length
    if (count === 0) {
      toastError('没有等待处理的任务可取消')
      return
    }
    mutateTasks((prev) =>
      prev.map((task) =>
        task.status === 'queued' ? { ...task, status: 'cancelled', message: '已取消（尚未开始处理）' } : task
      )
    )
  }

  const clearImportTasks = (): void => {
    if (importRunningRef.current || tasksRef.current.some((task) => task.status === 'queued' || task.status === 'importing')) {
      toastError('还有导入任务正在进行，请稍后再清除记录')
      return
    }
    mutateTasks(() => [])
    setFolderImportSummary(null)
  }

  const rebuildSearchIndex = async (): Promise<void> => {
    if (rebuildingIndex) return
    setRebuildingIndex(true)
    try {
      const res = await window.api.library.rebuildSearchIndex()
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const { indexed, failed } = res.data
      toastSuccess(failed > 0 ? `全文索引已重建：${indexed} 个文件，${failed} 个正文读取失败` : `全文索引已重建：${indexed} 个文件`)
      bumpRefresh()
    } catch (caught) {
      toastError(errorMessage(caught, '重建全文索引失败'))
    } finally {
      setRebuildingIndex(false)
    }
  }

  // ===== 文件操作 =====
  const openTransferDialog = (mode: 'move' | 'copy', file: LibraryFile): void => {
    if (folders.length === 0) {
      toastError('资料库还没有可用文件夹')
      return
    }
    const defaultTarget =
      mode === 'copy'
        ? selectedFolderId ?? file.folderId
        : folders.find((folder) => folder.id !== file.folderId)?.id ?? file.folderId
    setTransferFileDialog({ mode, file, targetFolderId: defaultTarget })
  }

  const handleFileAction = (action: FileAction, file: LibraryFile): void => {
    switch (action) {
      case 'rename':
        setRenameFileDialog({ file, name: file.name })
        return
      case 'move':
        openTransferDialog('move', file)
        return
      case 'copy':
        openTransferDialog('copy', file)
        return
      case 'download':
        void (async () => {
          try {
            const res = await window.api.library.downloadFile(file.id)
            if (!res.ok) {
              toastError(res.error)
              return
            }
            if (res.data) toastSuccess(`已下载到：${res.data}`)
          } catch (caught) {
            toastError(errorMessage(caught, '下载失败'))
          }
        })()
        return
      case 'open':
        void (async () => {
          try {
            const res = await window.api.library.openWithSystem(file.id)
            if (!res.ok) toastError(res.error)
          } catch (caught) {
            toastError(errorMessage(caught, '调用系统程序失败'))
          }
        })()
        return
      case 'version':
        void (async () => {
          try {
            const res = await window.api.library.addVersion(file.id)
            if (!res.ok) {
              toastError(res.error)
              return
            }
            if (!res.data) return
            toastSuccess(`「${res.data.name}」新版本已上传，正在重新解析`)
            setDetailFile(res.data)
            bumpRefresh()
            setDetailNonce((value) => value + 1)
          } catch (caught) {
            toastError(errorMessage(caught, '上传新版本失败'))
          }
        })()
        return
      case 'retry':
        void retryFileParse(file)
        return
      case 'locate':
        locateFile(file)
        return
      case 'delete':
        void confirmDeleteFile(file)
        return
    }
  }

  const retryFileParse = async (file: LibraryFile): Promise<void> => {
    try {
      const res = await window.api.library.retryParse(file.id)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setDetailFile((prev) => (prev && prev.id === file.id ? res.data : prev))
      setItems((prev) => prev.map((item) => (item.file.id === file.id ? { ...item, file: res.data } : item)))
      setDetailNonce((value) => value + 1)
      toastSuccess('已重新加入解析队列')
    } catch (caught) {
      toastError(errorMessage(caught, '重新解析失败'))
    }
  }

  /** 定位到文件所在文件夹（保留详情与预览）；搜索/最近添加/全部资料中点击结果时使用 */
  const locateFile = (file: LibraryFile): void => {
    const ancestors = getFolderPath(folders, file.folderId)
      .slice(0, -1)
      .map((folder) => folder.id)
    setExpandedIds((prev) => new Set([...prev, ...ancestors, file.folderId]))
    setView('browse')
    setSelectedFolderId(file.folderId)
    setSearchScope('folder')
    setKeyword('')
    setTypeFilter('all')
    setPage(1)
    setSort(null)
    setOrder(null)
    setSelectedFileId(file.id)
    setDetailFile(file)
  }

  const selectItem = (item: LibrarySearchItem): void => {
    const file = item.file
    const fromSearch = keyword.trim().length > 0
    if (fromSearch || view === 'recent' || selectedFolderId === null || file.folderId !== selectedFolderId) {
      locateFile(file)
    } else {
      setSelectedFileId(file.id)
      setDetailFile(file)
    }
  }

  const confirmDeleteFile = async (file: LibraryFile): Promise<void> => {
    const confirmed = await askConfirm({
      level: 'danger',
      title: `删除文件「${file.name}」？`,
      description:
        '删除后该文件会从资料库列表中移除（软删除记录），不会物理删除受管存储中的文件和历史版本，也不会删除或改动您电脑上的原始文件。',
      confirmLabel: '确认删除'
    })
    if (!confirmed) return
    try {
      const res = await window.api.library.deleteFile({ fileId: file.id })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      if (selectedFileIdRef.current === file.id) {
        setSelectedFileId(null)
        setDetailFile(null)
      }
      toastSuccess('文件已删除（软删除）')
      void reloadFolders()
      bumpRefresh()
    } catch (caught) {
      toastError(errorMessage(caught, '删除文件失败'))
    }
  }

  const submitRenameFile = async (): Promise<void> => {
    if (!renameFileDialog || busy) return
    const name = renameFileDialog.name.trim()
    if (!name) {
      toastError('文件名称不能为空')
      return
    }
    setBusy(true)
    try {
      const res = await window.api.library.renameFile({ fileId: renameFileDialog.file.id, name })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setRenameFileDialog(null)
      setDetailFile((prev) => (prev && prev.id === res.data.id ? res.data : prev))
      toastSuccess('文件已重命名')
      bumpRefresh()
      setDetailNonce((value) => value + 1)
    } catch (caught) {
      toastError(errorMessage(caught, '重命名文件失败'))
    } finally {
      setBusy(false)
    }
  }

  const submitTransferFile = async (): Promise<void> => {
    if (!transferFileDialog || busy) return
    const { mode, file, targetFolderId } = transferFileDialog
    if (!targetFolderId) {
      toastError('请选择目标文件夹')
      return
    }
    if (mode === 'move' && targetFolderId === file.folderId) {
      toastError('文件已经在该文件夹中')
      return
    }
    setBusy(true)
    try {
      const res =
        mode === 'move'
          ? await window.api.library.moveFile({ fileId: file.id, folderId: targetFolderId })
          : await window.api.library.copyFile({ fileId: file.id, folderId: targetFolderId })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setTransferFileDialog(null)
      toastSuccess(mode === 'move' ? '文件已移动' : '文件已复制')
      if (mode === 'copy') {
        const targetVisible =
          view === 'browse' && (selectedFolderId === null || selectedFolderId === targetFolderId)
        if (targetVisible) {
          setSelectedFileId(res.data.id)
          setDetailFile(res.data)
        }
      } else if (selectedFolderId !== null && selectedFolderId !== targetFolderId) {
        setSelectedFileId(null)
        setDetailFile(null)
      } else {
        setDetailFile((prev) => (prev && prev.id === res.data.id ? res.data : prev))
      }
      void reloadFolders()
      bumpRefresh()
      setDetailNonce((value) => value + 1)
    } catch (caught) {
      toastError(errorMessage(caught, mode === 'move' ? '移动文件失败' : '复制文件失败'))
    } finally {
      setBusy(false)
    }
  }

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }
  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }
  const handleDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    if (!selectedFolderId) {
      toastError('请先在左侧选择要导入到的目标文件夹（或使用「导入文件夹」按原目录结构导入）')
      return
    }
    const dropped = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
    const paths = window.api.library.pathsFromDrop(dropped)
    if (paths.length === 0) {
      toastError('未能识别拖拽的文件路径，请使用「上传文件」按钮选择文件')
      return
    }
    enqueueImports(paths)
  }

  const importBusy = importTasks.some((task) => task.status === 'queued' || task.status === 'importing')
  const importFinished = importTasks.filter((task) => task.status === 'done' || task.status === 'error' || task.status === 'cancelled').length
  const importProgress = importTasks.length > 0 ? Math.round((importFinished / importTasks.length) * 100) : 0
  const batchTasks = folderImportSummary
    ? importTasks.filter((task) => task.batchId !== undefined)
    : []
  const batchDone = batchTasks.filter((task) => task.status === 'done').length
  const batchError = batchTasks.filter((task) => task.status === 'error').length
  const batchCancelled = batchTasks.filter((task) => task.status === 'cancelled').length
  const queuedCount = importTasks.filter((task) => task.status === 'queued').length
  const folderImportTargetLabel = selectedFolderId ? `「${currentFolder?.name ?? '当前文件夹'}」下` : '资料库顶层'
  const visibleJob = importJobs.find((job) => job.id !== hiddenJobId) ?? null
  const jobDoneCount = visibleJob ? visibleJob.importedCount + visibleJob.failedCount : 0
  const jobPercent = visibleJob && visibleJob.totalFiles > 0 ? Math.round((jobDoneCount / visibleJob.totalFiles) * 100) : 0
  const jobStatusText = visibleJob
    ? visibleJob.status === 'running'
      ? '正在导入'
      : visibleJob.status === 'paused'
        ? '已暂停'
        : visibleJob.status === 'pending'
          ? '待开始'
          : visibleJob.status === 'completed'
            ? '已完成'
            : '已取消'
    : ''

  return (
    <div
      className="relative min-h-full"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <PageContainer>
        <LibraryTabs active="files" />
        <PageTitle
          title="资料库 · 文件资料"
          description="客户端内部的本地技术资料中心：自由创建多级文件夹，导入单个文件或整个文件夹（保留目录层级），通过文件名和文档正文检索资料；文件副本保存在 LCTERA 数据目录的受管存储中，不依赖电脑上的原始路径。"
          actions={
            <>
              <SecondaryButton
                size="sm"
                icon={<FolderInput size={13} aria-hidden="true" />}
                onClick={() => void openFolderImportPicker()}
                title="选择电脑上的一个文件夹，递归扫描并保留内部子文件夹层级导入当前文件夹"
              >
                导入文件夹
              </SecondaryButton>
              <SecondaryButton
                size="sm"
                icon={<Upload size={13} aria-hidden="true" />}
                onClick={() => void openImportPicker()}
                title="选择文件导入到当前选中的文件夹（支持多选）"
              >
                上传文件
              </SecondaryButton>
              <PrimaryButton size="sm" icon={<FolderPlus size={14} aria-hidden="true" />} onClick={openCreateRoot}>
                新建文件夹
              </PrimaryButton>
            </>
          }
        />

        {error ? (
          <div className="v4-notice v4-notice-error" role="alert">
            资料库读取失败：{error}。请确认数据库已升级到最新版本或稍后刷新重试。
          </div>
        ) : null}

        {visibleJob ? (
          <InfoCard
            padding="sm"
            className="mb-4"
            title={`整夹导入任务「${visibleJob.rootName}」`}
            description={
              visibleJob.status === 'running'
                ? '主进程后台逐个文件导入；可随时暂停。关闭软件后重新打开点「继续」会从断点接着导入。'
                : visibleJob.status === 'paused'
                  ? '任务已暂停：已导入的文件不会重复导入，点「继续」从断点续跑。'
                  : visibleJob.status === 'pending'
                    ? '任务已创建，等待开始。'
                    : '任务已结束：失败、跳过、未完成的文件都不会计入成功。'
            }
            actions={
              <>
                {visibleJob.status === 'running' ? (
                  <SecondaryButton size="sm" disabled={jobBusy} onClick={() => void pauseImportJob(visibleJob.id)}>
                    暂停
                  </SecondaryButton>
                ) : null}
                {visibleJob.status === 'paused' || visibleJob.status === 'pending' ? (
                  <PrimaryButton size="sm" loading={jobBusy} onClick={() => void startImportJob(visibleJob.id)}>
                    继续
                  </PrimaryButton>
                ) : null}
                {visibleJob.failedCount > 0 && visibleJob.status !== 'running' ? (
                  <SecondaryButton size="sm" disabled={jobBusy} onClick={() => void retryFailedImportJob(visibleJob.id)}>
                    重试失败项（{visibleJob.failedCount}）
                  </SecondaryButton>
                ) : null}
                <SecondaryButton size="sm" onClick={() => setHiddenJobId(visibleJob.id)}>
                  隐藏记录
                </SecondaryButton>
              </>
            }
          >
            <div className="flex flex-wrap items-center gap-3">
              <div className="h-1.5 min-w-[160px] flex-1 overflow-hidden rounded-full bg-surface2">
                <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${jobPercent}%` }} />
              </div>
              <span className="text-[11.5px] text-secondary">
                {jobStatusText} · {jobDoneCount} / {visibleJob.totalFiles}（{jobPercent}%）
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-secondary">
              <span>已导入 {visibleJob.importedCount}</span>
              <span className={visibleJob.failedCount > 0 ? 'text-red-300' : undefined}>失败 {visibleJob.failedCount}</span>
              <span>待处理 {visibleJob.pendingCount}</span>
              <span title="内容与已有文件相同（SHA-256 一致）只做标记，不跳过、不覆盖">
                内容重复（已标记未跳过）{visibleJob.duplicateCount}
              </span>
              <span>扫描跳过 {visibleJob.skippedCount}</span>
              <span>文件夹 {visibleJob.totalFolders}</span>
            </div>
            {visibleJob.lastError ? <div className="mt-2 text-[11.5px] text-amber-200">{visibleJob.lastError}</div> : null}
            {visibleJob.failedCount > 0 ? (
              <details
                className="mt-2"
                onToggle={(event) => {
                  if ((event.target as HTMLDetailsElement).open) void loadJobFailedItems(visibleJob.id)
                }}
              >
                <summary className="cursor-pointer text-[11px] text-tertiary hover:text-primary">查看失败文件及原因</summary>
                <div className="mt-1.5 max-h-[120px] space-y-1 overflow-y-auto pr-1 text-[11px] text-tertiary">
                  {(failedItemsByJob[visibleJob.id] ?? []).map((item, index) => (
                    <div key={`${item.relativePath}-${index}`} className="break-words">
                      {item.relativePath}：{item.errorMessage ?? '导入失败'}
                    </div>
                  ))}
                  {(failedItemsByJob[visibleJob.id] ?? []).length === 0 ? <div>正在读取失败项…</div> : null}
                </div>
              </details>
            ) : null}
          </InfoCard>
        ) : null}

        {importTasks.length > 0 ? (
          <InfoCard padding="sm" className="mb-4" title="导入记录" description="单个文件导入失败不影响其他文件继续导入；可取消尚未开始处理的任务。">
            <div className="flex flex-wrap items-center gap-3">
              <div className="h-1.5 min-w-[160px] flex-1 overflow-hidden rounded-full bg-surface2">
                <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${importProgress}%` }} />
              </div>
              <span className="text-[11.5px] text-secondary">
                {importBusy ? '正在导入' : '导入已结束'} · {importFinished} / {importTasks.length}
              </span>
              {queuedCount > 0 ? (
                <SecondaryButton size="sm" onClick={cancelAllQueued}>
                  取消剩余 {queuedCount} 个
                </SecondaryButton>
              ) : null}
              <SecondaryButton size="sm" onClick={clearImportTasks} disabled={importBusy}>
                清除记录
              </SecondaryButton>
            </div>
            {folderImportSummary ? (
              <div className="mt-2.5 rounded-lg border border-line/70 bg-surface2/30 px-2.5 py-2 text-[11.5px] leading-5 text-secondary">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-primary">整夹导入「{folderImportSummary.rootName}」</span>
                  <span>扫描：{folderImportSummary.totalFolders} 个子文件夹 / {folderImportSummary.totalFiles} 个文件</span>
                  <span>成功 {batchDone}</span>
                  {batchError > 0 ? <span className="text-red-300">失败 {batchError}</span> : null}
                  {batchCancelled > 0 ? <span className="text-tertiary">已取消 {batchCancelled}</span> : null}
                  {folderImportSummary.skipped.length > 0 ? (
                    <span className="text-amber-200">跳过 {folderImportSummary.skipped.length} 项</span>
                  ) : null}
                </div>
                {folderImportSummary.skipped.length > 0 ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[11px] text-tertiary hover:text-primary">
                      查看跳过的文件/文件夹及原因
                    </summary>
                    <div className="mt-1.5 max-h-[120px] space-y-1 overflow-y-auto pr-1 text-[11px] text-tertiary">
                      {folderImportSummary.skipped.map((item, index) => (
                        <div key={`${item.relativePath}-${index}`} className="break-words">
                          {item.relativePath}：{item.reason}
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}
            <div className="mt-3 max-h-[190px] space-y-1.5 overflow-y-auto pr-1">
              {importTasks.map((task) => (
                <div key={task.id} className="flex items-start justify-between gap-3 rounded-lg border border-line/70 bg-surface2/30 px-2.5 py-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 shrink-0" aria-hidden="true">
                      {task.status === 'done' ? (
                        <CheckCircle2 size={14} className="text-emerald-300" />
                      ) : task.status === 'error' ? (
                        <AlertTriangle size={14} className="text-red-300" />
                      ) : task.status === 'importing' ? (
                        <Loader2 size={14} className="animate-spin text-sky-300" />
                      ) : task.status === 'cancelled' ? (
                        <X size={14} className="text-tertiary" />
                      ) : (
                        <Upload size={14} className="text-tertiary" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-primary" title={task.name}>
                        {task.name}
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-tertiary" title={`${task.folderName} · ${task.sourcePath}`}>
                        目标：{task.folderName} ·{' '}
                        {task.status === 'queued'
                          ? '等待处理'
                          : task.status === 'importing'
                            ? '正在导入并写入受管存储…'
                            : task.status === 'done'
                              ? '导入成功'
                              : task.status === 'cancelled'
                                ? '已取消'
                                : '导入失败'}
                      </div>
                      {task.message ? (
                        <div
                          className={`mt-1 break-words text-[11px] leading-4 ${task.status === 'error' ? 'text-red-300' : task.status === 'done' ? 'text-amber-200' : 'text-tertiary'}`}
                        >
                          {task.message}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {task.status === 'queued' ? (
                    <button
                      type="button"
                      className="v4-link shrink-0 whitespace-nowrap text-[11px]"
                      onClick={() => cancelQueuedTask(task)}
                    >
                      取消
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </InfoCard>
        ) : null}

        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[220px_minmax(0,1fr)_320px]">
          <FolderTree
            folders={folders}
            currentFolder={currentFolder}
            selectedFolderId={selectedFolderId}
            view={view}
            expandedIds={expandedIds}
            loading={folderLoading}
            refreshing={refreshing}
            totalFileCount={totalLibraryFiles}
            onSelectFolder={selectFolder}
            onSelectRecent={selectRecent}
            onToggleExpand={toggleExpanded}
            onRefresh={() => void refresh()}
            onCreateRoot={openCreateRoot}
            onCreateSub={openCreateSub}
            onRename={openRenameFolder}
            onMove={openMoveFolder}
            onDelete={(folder) => void confirmDeleteFolder(folder)}
          />

          <FileListPanel
            breadcrumb={breadcrumb}
            view={view}
            onNavigateFolder={selectFolder}
            items={items}
            result={result}
            loading={fileLoading}
            keyword={keyword}
            onKeywordChange={(value) => {
              setKeyword(value)
              setPage(1)
            }}
            typeFilter={typeFilter}
            onTypeFilterChange={(value) => {
              setTypeFilter(value)
              setPage(1)
            }}
            typeOptions={typeOptions}
            searchScope={searchScope}
            onSearchScopeChange={(scope) => {
              setSearchScope(scope)
              setPage(1)
              setSelectedFileId(null)
              setDetailFile(null)
            }}
            canScopeFolder={selectedFolderId !== null}
            sort={effectiveSort}
            onSortChange={(value) => {
              setSort(value)
              setOrder(null)
              setPage(1)
            }}
            order={effectiveOrder}
            onOrderToggle={() => {
              setOrder(effectiveOrder === 'asc' ? 'desc' : 'asc')
              setPage(1)
            }}
            page={page}
            onPageChange={setPage}
            onRebuildIndex={() => void rebuildSearchIndex()}
            rebuildingIndex={rebuildingIndex}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            selectedFileId={selectedFileId}
            selectedFolderId={view === 'browse' ? selectedFolderId : null}
            onSelectItem={selectItem}
            onFileAction={handleFileAction}
            onClearFilters={clearFilters}
          />

          <FileDetailPanel
            currentFolder={currentFolder}
            selectedFile={selectedFile}
            folders={folders}
            preview={preview}
            previewLoading={previewLoading}
            previewError={previewError}
            versions={versions}
            versionsLoading={versionsLoading}
            onRetryParse={(file) => void retryFileParse(file)}
            onAddVersion={(file) => handleFileAction('version', file)}
            onDownload={(file) => handleFileAction('download', file)}
            onOpenWithSystem={(file) => handleFileAction('open', file)}
            onLocateFile={locateFile}
          />
        </div>

        <Modal
          open={folderDialog !== null}
          title={folderDialog?.title ?? ''}
          width={440}
          onClose={() => {
            if (!busy) setFolderDialog(null)
          }}
          footer={
            <>
              <SecondaryButton disabled={busy} onClick={() => setFolderDialog(null)}>
                取消
              </SecondaryButton>
              <PrimaryButton loading={busy} onClick={() => void submitFolderDialog()}>
                保存
              </PrimaryButton>
            </>
          }
        >
          <label className="v4-label" htmlFor="library-folder-name">
            文件夹名称
          </label>
          <input
            id="library-folder-name"
            className="v4-input w-full"
            value={folderName}
            maxLength={120}
            autoFocus
            placeholder="例如：产品资料、CAD 图纸、技术标准、历史项目"
            onChange={(event) => setFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submitFolderDialog()
              }
            }}
          />
          <div className="mt-2 text-[11.5px] leading-5 text-tertiary">
            支持多级目录（最多 10 级）；同一目录下不允许同名文件夹；名称不能包含斜杠，也不能是 . 或 ..
          </div>
        </Modal>

        <Modal
          open={folderImportPlan !== null}
          title={folderImportPlan ? `导入文件夹「${folderImportPlan.rootName}」` : '导入文件夹'}
          width={560}
          onClose={() => {
            if (!folderImportBusy) setFolderImportPlan(null)
          }}
          footer={
            <>
              <SecondaryButton disabled={folderImportBusy} onClick={() => setFolderImportPlan(null)}>
                取消
              </SecondaryButton>
              <PrimaryButton
                loading={folderImportBusy}
                disabled={!folderImportPlan || folderImportPlan.totalFiles === 0}
                onClick={() => void submitFolderImport()}
              >
                开始导入{folderImportPlan && folderImportPlan.totalFiles > 0 ? `（${folderImportPlan.totalFiles} 个文件）` : ''}
              </PrimaryButton>
            </>
          }
        >
          {folderImportPlan ? (
            <div className="space-y-3 text-[12px] leading-5 text-secondary">
              <div className="rounded-lg border border-line/70 bg-surface2/30 px-3 py-2">
                <div>
                  来源文件夹：<span className="font-medium text-primary">{folderImportPlan.rootName}</span>
                </div>
                <div className="mt-0.5 break-all text-[11px] text-tertiary">{folderImportPlan.rootPath}</div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-line/70 px-3 py-2">
                  <div className="text-[11px] text-tertiary">保留子文件夹</div>
                  <div className="mt-0.5 text-[16px] font-semibold text-primary">{folderImportPlan.totalFolders}</div>
                </div>
                <div className="rounded-lg border border-line/70 px-3 py-2">
                  <div className="text-[11px] text-tertiary">待导入文件</div>
                  <div className="mt-0.5 text-[16px] font-semibold text-primary">{folderImportPlan.totalFiles}</div>
                </div>
                <div className="rounded-lg border border-line/70 px-3 py-2">
                  <div className="text-[11px] text-tertiary">跳过条目</div>
                  <div className="mt-0.5 text-[16px] font-semibold text-primary">{folderImportPlan.skipped.length}</div>
                </div>
              </div>
              <div className="text-[11.5px] leading-5 text-tertiary">
                导入位置：{folderImportTargetLabel}，会创建同名文件夹「{folderImportPlan.rootName}」并保留内部子文件夹层级。
                只复制文件到资料库受管存储，不移动、不删除原始文件夹中的任何文件；同名文件或内容重复（SHA-256 相同）会按现有规则提示，不静默覆盖。
              </div>
              {folderImportPlan.skipped.length > 0 ? (
                <div className="max-h-[130px] space-y-1 overflow-y-auto rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11px] leading-4 text-amber-200">
                  <div className="font-medium">以下条目不会导入：</div>
                  {folderImportPlan.skipped.map((item, index) => (
                    <div key={`${item.relativePath}-${index}`} className="break-all">
                      {item.relativePath}：{item.reason}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </Modal>

        <Modal
          open={moveDialog !== null}
          title={moveDialog ? `移动文件夹「${moveDialog.folder.name}」` : '移动文件夹'}
          width={460}
          onClose={() => {
            if (!busy) setMoveDialog(null)
          }}
          footer={
            <>
              <SecondaryButton disabled={busy} onClick={() => setMoveDialog(null)}>
                取消
              </SecondaryButton>
              <PrimaryButton loading={busy} onClick={() => void submitMoveFolder()}>
                确认移动
              </PrimaryButton>
            </>
          }
        >
          <SelectInput
            label="移动到"
            value={moveDialog?.targetParentId ?? ''}
            onChange={(value) => setMoveDialog((prev) => (prev ? { ...prev, targetParentId: value } : prev))}
            options={moveFolderOptions}
          />
          <div className="mt-2 text-[11.5px] leading-5 text-tertiary">
            不能移动到当前文件夹自身或其子文件夹里；移动后总层级不能超过 12 级；移动到顶层后它会出现在目录树根节点。
          </div>
        </Modal>

        <Modal
          open={renameFileDialog !== null}
          title={renameFileDialog ? `重命名文件「${renameFileDialog.file.name}」` : '重命名文件'}
          width={460}
          onClose={() => {
            if (!busy) setRenameFileDialog(null)
          }}
          footer={
            <>
              <SecondaryButton disabled={busy} onClick={() => setRenameFileDialog(null)}>
                取消
              </SecondaryButton>
              <PrimaryButton loading={busy} onClick={() => void submitRenameFile()}>
                保存
              </PrimaryButton>
            </>
          }
        >
          <label className="v4-label" htmlFor="library-file-name">
            显示名称（只修改资料库中的名称，不修改受管存储中的原始内容）
          </label>
          <input
            id="library-file-name"
            className="v4-input w-full"
            value={renameFileDialog?.name ?? ''}
            maxLength={255}
            autoFocus
            onChange={(event) =>
              setRenameFileDialog((prev) => (prev ? { ...prev, name: event.target.value } : prev))
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submitRenameFile()
              }
            }}
          />
          <div className="mt-2 text-[11.5px] leading-5 text-tertiary">
            同目录下不允许同名文件；扩展名会被保留用于类型判断与预览，请勿随意改动扩展名。
          </div>
        </Modal>

        <Modal
          open={transferFileDialog !== null}
          title={
            transferFileDialog
              ? `${transferFileDialog.mode === 'move' ? '移动' : '复制'}文件「${transferFileDialog.file.name}」`
              : '移动到'
          }
          width={460}
          onClose={() => {
            if (!busy) setTransferFileDialog(null)
          }}
          footer={
            <>
              <SecondaryButton disabled={busy} onClick={() => setTransferFileDialog(null)}>
                取消
              </SecondaryButton>
              <PrimaryButton loading={busy} onClick={() => void submitTransferFile()}>
                {transferFileDialog?.mode === 'move' ? '确认移动' : '确认复制'}
              </PrimaryButton>
            </>
          }
        >
          <SelectInput
            label="目标文件夹"
            value={transferFileDialog?.targetFolderId ?? ''}
            onChange={(value) =>
              setTransferFileDialog((prev) => (prev ? { ...prev, targetFolderId: value } : prev))
            }
            options={transferFolderOptions}
          />
          <div className="mt-2 text-[11.5px] leading-5 text-tertiary">
            {transferFileDialog?.mode === 'move'
              ? '移动只修改数据库中的文件夹归属，不移动受管存储中的物理文件。'
              : '复制会生成新的文件记录和独立受管存储副本（版本从 V1 开始），不共享原文件的存储对象；同目录重名会自动追加「 - 副本」。'}
          </div>
        </Modal>
      </PageContainer>

      {dragActive ? (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand/60 bg-[rgba(10,22,40,0.82)] px-6 backdrop-blur-sm">
          <div className="text-center">
            <Upload size={30} className="mx-auto text-brand" aria-hidden="true" />
            <div className="mt-3 text-[15px] font-semibold text-primary">
              {selectedFolderId ? `释放鼠标，导入到「${currentFolder?.name ?? '当前文件夹'}」` : '请先在左侧选择目标文件夹'}
            </div>
            <div className="mt-1 text-[12px] text-tertiary">
              原始文件只读，资料库会复制一份到受管存储并自动校验大小与 SHA-256。
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}