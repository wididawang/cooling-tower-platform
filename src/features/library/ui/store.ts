import { create } from 'zustand'
import type { LibraryCategory, LibraryPage, LibraryQuery, LibraryStats } from '@shared/types'

interface LibraryState {
  stats: LibraryStats | null
  keyword: string
  category: LibraryCategory | ''
  dir: string
  exts: string[]
  page: LibraryPage
  loading: boolean
  setKeyword: (value: string) => void
  setCategory: (value: LibraryCategory | '') => void
  setDir: (value: string) => void
  setExts: (value: string[]) => void
  setPage: (value: number) => void
  loadStats: () => Promise<void>
  loadPage: () => Promise<void>
}

const EMPTY_PAGE: LibraryPage = { items: [], total: 0, page: 1, pageSize: 50 }

/** 连续改关键词/筛选时可能同时有好几个查询在飞，只让最后一次的结果落界面，避免旧结果盖新结果 */
let loadToken = 0

function buildQuery(state: LibraryState, page: number): LibraryQuery {
  return {
    keyword: state.keyword.trim() || undefined,
    category: state.category || undefined,
    dir: state.dir || undefined,
    exts: state.exts.length > 0 ? state.exts : undefined,
    page,
    pageSize: state.page.pageSize
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  stats: null,
  keyword: '',
  category: '',
  dir: '',
  exts: [],
  page: EMPTY_PAGE,
  loading: false,

  setKeyword: (value) => set({ keyword: value, page: { ...get().page, page: 1 } }),
  setCategory: (value) => set({ category: value, page: { ...get().page, page: 1 } }),
  setDir: (value) => set({ dir: value, page: { ...get().page, page: 1 } }),
  setExts: (value) => set({ exts: value, page: { ...get().page, page: 1 } }),
  setPage: (value) => set({ page: { ...get().page, page: value } }),

  loadStats: async () => {
    const result = await window.api.library.stats()
    if (result.ok) set({ stats: result.data })
  },

  loadPage: async () => {
    const token = (loadToken += 1)
    set({ loading: true })
    const result = await window.api.library.query(buildQuery(get(), get().page.page))
    if (token !== loadToken) return
    set({ loading: false })
    if (!result.ok) {
      // 索引为空时只是提示，不刷错误弹窗打架
      set({ page: EMPTY_PAGE })
      return
    }
    set({ page: result.data })
  }
}))

