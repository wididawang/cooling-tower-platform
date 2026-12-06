import { useEffect, useMemo, useState } from 'react'
import { ATTACHMENT_CATEGORY_LABELS } from '@shared/constants'
import type { Attachment, AttachmentCategory } from '@shared/types'
import { useAttachmentStore } from '@features/project/ui/attachmentStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'

interface AttachmentListProps {
  projectId: string
  categories: AttachmentCategory[]
  /** 只显示允许的分类，默认取 categories 第一个 */
  defaultCategory?: AttachmentCategory
}

export default function AttachmentList({ projectId, categories, defaultCategory }: AttachmentListProps): JSX.Element {
  const items = useAttachmentStore((state) => state.items)
  const loading = useAttachmentStore((state) => state.loading)
  const load = useAttachmentStore((state) => state.load)
  const reset = useAttachmentStore((state) => state.reset)

  const [category, setCategory] = useState<AttachmentCategory>(defaultCategory ?? categories[0] ?? 'contract')
  const [adding, setAdding] = useState(false)
  const [archiving, setArchiving] = useState<Attachment | null>(null)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [opening, setOpening] = useState('')

  useEffect(() => {
    void load(projectId)
    return () => {
      reset()
    }
  }, [projectId, load, reset])

  const grouped = useMemo(() => {
    return categories
      .map((item) => ({ category: item, rows: items.filter((row) => row.category === item) }))
      .filter((group) => group.rows.length > 0)
  }, [categories, items])

  const addFiles = async (): Promise<void> => {
    setAdding(true)
    const result = await window.api.attachment.add({ projectId, category })
    setAdding(false)
    if (!result.ok) {
      // 批量添加时可能部分成功，先刷新列表再把失败原因告诉用户
      await load(projectId)
      toastError(result.error)
      return
    }
    if (result.data.length === 0) return
    toastSuccess(`已添加 ${result.data.length} 个文件`)
    await load(projectId)
  }

  const openFile = async (row: Attachment): Promise<void> => {
    setOpening(row.id)
    const result = await window.api.app.openPath(row.absPath)
    setOpening('')
    if (!result.ok) toastError(result.error)
  }

  const revealFile = async (row: Attachment): Promise<void> => {
    const result = await window.api.attachment.reveal(row.id)
    if (!result.ok) toastError(result.error)
  }

  const saveRev = async (row: Attachment, value: string): Promise<void> => {
    if ((row.rev ?? '') === value.trim()) return
    const result = await window.api.attachment.setRev({ id: row.id, rev: value.trim().length > 0 ? value : null })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`版本已更新为 ${result.data.rev ?? '未填写'}`)
    await load(projectId)
  }

  const confirmArchive = async (): Promise<void> => {
    if (!archiving) return
    setArchiveBusy(true)
    const result = await window.api.attachment.remove(archiving.id)
    setArchiveBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`《${archiving.fileName}》已移入 99_归档`)
    setArchiving(null)
    await load(projectId)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="card flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="text-[12px] text-slate-500">分类</span>
        <select
          className="input max-w-[150px]"
          value={category}
          onChange={(event) => setCategory(event.target.value as AttachmentCategory)}
        >
          {categories.map((item) => (
            <option key={item} value={item}>
              {ATTACHMENT_CATEGORY_LABELS[item]}
            </option>
          ))}
        </select>
        <button type="button" className="btn-primary" disabled={adding} onClick={() => void addFiles()}>
          {adding ? '添加中…' : '+ 添加文件'}
        </button>
        <span className="ml-auto text-[12px] text-slate-400">
          {loading ? '加载中…' : `共 ${items.length} 个文件`}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <EmptyState
            title="还没有附件"
            description={`选择分类后点“添加文件”，文件会被复制进项目对应子目录并记录大小与校验值，原文件不受影响。`}
            action={
              <button type="button" className="btn" disabled={adding} onClick={() => void addFiles()}>
                添加文件
              </button>
            }
          />
        </div>
      ) : (
        grouped.map((group) => (
          <div key={group.category} className="card overflow-hidden">
            <div className="flex h-9 items-center justify-between border-b border-line bg-[#f2f4f7] px-3">
              <span className="text-[12px] font-medium text-slate-600">{ATTACHMENT_CATEGORY_LABELS[group.category]}</span>
              <span className="text-[11px] text-slate-400">{group.rows.length} 个</span>
            </div>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">文件名</th>
                  <th className="th w-[90px]">大小</th>
                  <th className="th w-[80px]">版本</th>
                  <th className="th w-[130px]">添加时间</th>
                  <th className="th w-[130px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {group.rows.map((row) => (
                  <tr key={row.id} className="h-9 even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                    <td className="td">
                      <div className="truncate" title={row.relPath}>
                        {row.fileName}
                      </div>
                      <div className="truncate text-[11px] text-slate-400" title={row.relPath}>
                        {row.relPath}
                      </div>
                    </td>
                    <td className="td text-slate-500">{formatBytes(row.sizeBytes)}</td>
                    <td className="td">
                      <input
                        className="input h-6 max-w-[64px] px-1 text-[12px]"
                        defaultValue={row.rev ?? ''}
                        placeholder="—"
                        onBlur={(event) => void saveRev(row, event.target.value)}
                      />
                    </td>
                    <td className="td text-slate-500">{formatDateTime(row.createdAt)}</td>
                    <td className="td">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="text-brand hover:underline disabled:text-slate-400"
                          disabled={opening === row.id}
                          onClick={() => void openFile(row)}
                        >
                          打开
                        </button>
                        <button type="button" className="text-brand hover:underline" onClick={() => void revealFile(row)}>
                          定位
                        </button>
                        <button
                          type="button"
                          className="text-[#b1352a] hover:underline"
                          onClick={() => setArchiving(row)}
                        >
                          归档
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}

      <Modal
        open={archiving !== null}
        title="归档附件"
        width={460}
        onClose={() => {
          if (!archiveBusy) setArchiving(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={archiveBusy} onClick={() => setArchiving(null)}>
              取消
            </button>
            <button type="button" className="btn-danger" disabled={archiveBusy} onClick={() => void confirmArchive()}>
              {archiveBusy ? '归档中…' : '确认归档'}
            </button>
          </>
        }
      >
        <div className="text-[13px] leading-6 text-slate-700">
          确认归档 <span className="font-medium">{archiving?.fileName}</span> ？
          <div className="mt-2 text-[12px] text-slate-500">
            文件不会被删除，而是移动到项目下的 99_归档 目录并按“文件名_时间戳”重命名；列表里不再显示，可在归档目录里找回。
          </div>
        </div>
      </Modal>
    </div>
  )
}
