import { create } from 'zustand'
import type {
  CadImportResult,
  FileKind,
  Workspace,
  WorkspaceDetail,
  WorkspaceFilePage,
  WorkspaceQuery
} from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

interface WorkspaceState {
  list: Workspace[]
  activeId: string | null
  detail: WorkspaceDetail | null
  keyword: string
  kind: FileKind | ''
  allWindows: boolean
  page: WorkspaceFilePage
  loading: boolean
  busy: boolean
  loadList: () => Promise<void>
  select: (id: string) => Promise<void>
  createWindow: () => Promise<void>
  rename: (patch: { name?: string; note?: string | null }) => Promise<void>
  renameById: (id: string, patch: { name?: string; note?: string | null }) => Promise<void>
  removeWindow: () => Promise<void>
  removeById: (id: string) => Promise<void>
  addPaths: (paths: string[]) => Promise<void>
  addPathsTo: (id: string, paths: string[]) => Promise<void>
  pickAndAdd: (mode: 'file' | 'directory') => Promise<void>
  importCad: (id: string, paths: string[]) => Promise<CadImportResult | null>
  pickCad: (id: string) => Promise<CadImportResult | null>
  removeRoot: (rootPath: string) => Promise<void>
  rescan: () => Promise<void>
  setKeyword: (value: string) => void
  setKind: (value: FileKind | '') => void
  setAllWindows: (value: boolean) => void
  setPage: (value: number) => void
  loadPage: () => Promise<void>
}

const EMPTY_PAGE: WorkspaceFilePage = { items: [], total: 0, page: 1, pageSize: 50 }

function buildQuery(state: WorkspaceState, page: number): WorkspaceQuery | null {
  const scopeId = state.allWindows ? undefined : state.activeId ?? undefined
  if (!scopeId && !state.allWindows) return null
  return {
    workspaceId: scopeId,
    keyword: state.keyword.trim() || undefined,
    kind: state.kind || undefined,
    page,
    pageSize: state.page.pageSize
  }
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  list: [],
  activeId: null,
  detail: null,
  keyword: '',
  kind: '',
  allWindows: false,
  page: EMPTY_PAGE,
  loading: false,
  busy: false,

  loadList: async () => {
    const result = await window.api.workspace.list()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ list: result.data })
  },

  select: async (id) => {
    set({ activeId: id, detail: null, page: { ...EMPTY_PAGE, pageSize: get().page.pageSize } })
    const result = await window.api.workspace.detail(id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ detail: result.data })
    await get().loadPage()
  },

  createWindow: async () => {
    const result = await window.api.workspace.create()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await get().loadList()
    await get().select(result.data.id)
  },

  rename: async (patch) => {
    const id = get().activeId
    if (!id) return
    await get().renameById(id, patch)
  },

  renameById: async (id, patch) => {
    const result = await window.api.workspace.rename(id, patch)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await get().loadList()
    if (get().activeId === id) {
      const detail = await window.api.workspace.detail(id)
      if (detail.ok) set({ detail: detail.data })
    }
  },

  removeWindow: async () => {
    const id = get().activeId
    if (!id) return
    await get().removeById(id)
  },

  removeById: async (id) => {
    const result = await window.api.workspace.remove(id)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const wasActive = get().activeId === id
    set({ page: EMPTY_PAGE })
    if (wasActive) set({ activeId: null, detail: null })
    await get().loadList()
    if (wasActive) {
      const rest = get().list
      if (rest.length > 0) await get().select(rest[0].id)
    }
  },

  addPaths: async (paths) => {
    let id = get().activeId
    if (!id) {
      const created = await window.api.workspace.create()
      if (!created.ok) {
        toastError(created.error)
        return
      }
      id = created.data.id
      await get().loadList()
      set({ activeId: id })
    }
    await get().addPathsTo(id, paths)
  },

  addPathsTo: async (id, paths) => {
    set({ busy: true })
    const result = await window.api.workspace.addPaths(id, paths)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    await get().loadList()
    if (get().activeId === id) set({ detail: result.data })
    await get().loadPage()
  },

  pickAndAdd: async (mode) => {
    let id = get().activeId
    if (!id) {
      await get().createWindow()
      id = get().activeId
      if (!id) return
    }
    set({ busy: true })
    const result = await window.api.workspace.pickAndAdd(id, mode)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (result.data === null) return
    set({ detail: result.data })
    await get().loadList()
    await get().loadPage()
  },

  importCad: async (id, paths) => {
    set({ busy: true })
    const result = await window.api.workspace.importCadFiles(id, paths)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return null
    }
    if (get().activeId === id) set({ detail: result.data.detail })
    await get().loadList()
    await get().loadPage()
    toastSuccess(`已复制 ${result.data.imported} 个 CAD 到 ${result.data.dir}`)
    if (result.data.skipped.length > 0) {
      toastError(`跳过了 ${result.data.skipped.length} 个：${result.data.skipped.slice(0, 2).join('；')}`)
    }
    return result.data
  },

  pickCad: async (id) => {
    set({ busy: true })
    const result = await window.api.workspace.pickCad(id)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return null
    }
    if (result.data === null) return null
    if (get().activeId === id) set({ detail: result.data.detail })
    await get().loadList()
    await get().loadPage()
    toastSuccess(`已复制 ${result.data.imported} 个 CAD 到 ${result.data.dir}`)
    if (result.data.skipped.length > 0) {
      toastError(`跳过了 ${result.data.skipped.length} 个：${result.data.skipped.slice(0, 2).join('；')}`)
    }
    return result.data
  },

  removeRoot: async (rootPath) => {
    const id = get().activeId
    if (!id) return
    set({ busy: true })
    const result = await window.api.workspace.removeRoot(id, rootPath)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ detail: result.data })
    await get().loadList()
    await get().loadPage()
  },

  rescan: async () => {
    const id = get().activeId
    if (!id) return
    set({ busy: true })
    const result = await window.api.workspace.rescan(id)
    set({ busy: false })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    set({ detail: result.data })
    await get().loadList()
    await get().loadPage()
  },

  setKeyword: (value) => set({ keyword: value, page: { ...get().page, page: 1 } }),
  setKind: (value) => set({ kind: value, page: { ...get().page, page: 1 } }),
  setAllWindows: (value) => set({ allWindows: value, page: { ...get().page, page: 1 } }),
  setPage: (value) => set({ page: { ...get().page, page: value } }),

  loadPage: async () => {
    const query = buildQuery(get(), get().page.page)
    if (!query) {
      set({ page: EMPTY_PAGE })
      return
    }
    set({ loading: true })
    const result = await window.api.workspace.query(query)
    set({ loading: false })
    if (!result.ok) {
      set({ page: EMPTY_PAGE })
      return
    }
    set({ page: result.data })
  }
}))
