import { create } from 'zustand'
import type { Attachment, AttachmentCategory } from '@shared/types'
import { toastError } from '@renderer/store/toastStore'

interface AttachmentState {
  projectId: string
  items: Attachment[]
  loading: boolean
  load: (projectId: string, category?: AttachmentCategory) => Promise<void>
  reset: () => void
}

/** 附件列表只读缓存；加文件、归档等写操作走 API 后再 refresh */
export const useAttachmentStore = create<AttachmentState>()((set) => ({
  projectId: '',
  items: [],
  loading: false,
  load: async (projectId, category) => {
    set({ loading: true })
    const result = await window.api.attachment.list(projectId, category)
    if (result.ok) {
      set({ projectId, items: result.data, loading: false })
      return
    }
    set({ loading: false })
    toastError(result.error)
  },
  reset: () => {
    set({ projectId: '', items: [], loading: false })
  }
}))
