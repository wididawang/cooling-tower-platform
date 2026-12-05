import { create } from 'zustand'
import type { Project, ProjectListQuery, ProjectStatus } from '@shared/types'
import { toastError } from '@renderer/store/toastStore'

interface ProjectState {
  items: Project[]
  keyword: string
  status: ProjectStatus | ''
  loading: boolean
  load: () => Promise<void>
  setKeyword: (keyword: string) => void
  setStatus: (status: ProjectStatus | '') => void
}

export const useProjectStore = create<ProjectState>()((set, get) => ({
  items: [],
  keyword: '',
  status: '',
  loading: false,
  load: async () => {
    const { keyword, status } = get()
    const query: ProjectListQuery = {}
    const trimmed = keyword.trim()
    if (trimmed.length > 0) query.keyword = trimmed
    if (status) query.status = status

    set({ loading: true })
    const result = await window.api.project.list(query)
    if (result.ok) {
      set({ items: result.data, loading: false })
      return
    }
    set({ loading: false })
    toastError(result.error)
  },
  setKeyword: (keyword) => {
    set({ keyword })
  },
  setStatus: (status) => {
    set({ status })
  }
}))
