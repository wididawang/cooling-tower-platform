import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  DocCategory,
  DocIndexCheckResult,
  DocLifecycle,
  DocLog,
  DocStatus,
  DuplicateDocumentGroup,
  TechDocument,
  TechDocumentInput,
  TechDocumentPage,
  TechDocumentQuery,
  TechDocumentStats
} from '@shared/types'
import Modal from '@renderer/components/Modal'
import EmptyState from '@renderer/components/EmptyState'
import { Button, FilterBar, SkeletonRows } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import DocV117Panel from './DocV117Panel'

const EXT_FILTERS: { value: string; label: string }[] = [
  { value: 'all', label: '全部类型' },
  { value: 'pdf', label: 'PDF' },
  { value: 'word', label: 'Word' },
  { value: 'excel', label: 'Excel / CSV' },
  { value: 'ppt', label: 'PPT' },
  { value: 'cad', label: 'CAD / 三维模型' },
  { value: 'image', label: '图片' },
  { value: 'txt', label: '文本 / Markdown' },
  { value: 'other', label: '其他' }
]

const LOG_ACTION_LABEL: Record<string, string> = {
  create: '登记归档',
  update: '编辑档案',
  void: '标记作废',
  restore: '恢复有效',
  remove: '移除索引',
  purge: '彻底删除档案'
}

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]+/).filter((item) => item.length > 0)
  return parts[parts.length - 1] ?? filePath
}

function titleFromFile(filePath: string): string {
  const name = baseName(filePath)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/* ------------------------------ 新增 / 编辑档案弹窗 ------------------------------ */

function DocEditModal({
  open,
  doc,
  categories,
  onClose,
  onSaved
}: {
  open: boolean
  doc: TechDocument | null
  categories: DocCategory[]
  onClose: () => void
  onSaved: (saved: TechDocument) => void
}): JSX.Element {
  const [form, setForm] = useState({
    docCode: '',
    title: '',
    category: '',
    productModel: '',
    projectId: '',
    filePath: '',
    version: '',
    status: 'valid' as DocStatus,
    docDate: '',
    source: '',
    owner: '',
    note: ''
  })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    setSaving(false)
    if (doc) {
      setForm({
        docCode: doc.docCode ?? '',
        title: doc.title,
        category: doc.category,
        productModel: doc.productModel ?? '',
        projectId: doc.projectId ?? '',
        filePath: doc.filePath,
        version: doc.version ?? '',
        status: doc.status,
        docDate: doc.docDate ?? '',
        source: doc.source ?? '',
        owner: doc.owner ?? '',
        note: doc.note ?? ''
      })
    } else {
      setForm({
        docCode: '',
        title: '',
        category: categories[0]?.name ?? '其他资料',
        productModel: '',
        projectId: '',
        filePath: '',
        version: '',
        status: 'valid',
        docDate: '',
        source: '本机归档',
        owner: '',
        note: ''
      })
    }
  }, [open, doc, categories])

  const set = (key: keyof typeof form, value: string): void => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const pickFile = async (): Promise<void> => {
    const picked = await window.api.documents.pickFiles()
    if (!picked.ok) {
      setError(picked.error)
      return
    }
    const first = picked.data[0]
    if (!first) return
    setForm((prev) => ({
      ...prev,
      filePath: first,
      title: prev.title.trim() ? prev.title : titleFromFile(first)
    }))
  }

  const submit = async (): Promise<void> => {
    const errors: string[] = []
    if (!form.title.trim()) errors.push('资料名称不能为空')
    if (!form.category.trim()) errors.push('请选择资料分类')
    if (!form.filePath.trim()) errors.push('请选择要归档的文件（路径不能为空）')
    if (errors.length > 0) {
      setError(errors[0])
      return
    }
    const payload: TechDocumentInput = {
      id: doc?.id,
      docCode: form.docCode.trim() || null,
      title: form.title.trim(),
      category: form.category,
      productModel: form.productModel.trim() || null,
      projectId: form.projectId.trim() || null,
      filePath: form.filePath.trim(),
      version: form.version.trim() || null,
      status: form.status,
      docDate: form.docDate.trim() || null,
      source: form.source.trim() || null,
      owner: form.owner.trim() || null,
      note: form.note.trim() || null
    }
    setSaving(true)
    setError(null)
    try {
      const response = await window.api.documents.save(payload)
      if (response.ok) {
        toastSuccess(doc ? '资料档案已保存' : '已新增归档记录')
        onSaved(response.data)
      } else {
        setError(response.error)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      title={doc ? `编辑资料档案：${doc.title}` : '新增归档记录'}
      width={720}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            取消
          </button>
          <button type="button" className="btn-primary" onClick={() => void submit()} disabled={saving}>
            {saving ? '保存中…' : '保存档案'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {error ? (
          <div className="rounded-ctl border border-[rgba(240,107,120,0.5)] bg-[rgba(240,107,120,0.1)] px-3 py-2 text-[12px] text-[#ffb4bc]">
            {error}
          </div>
        ) : null}

        <div>
          <div className="label">原文件（平台只登记路径，不复制、不移动、不改名）</div>
          <div className="flex gap-2">
            <input
              className="input mono min-w-0 flex-1 text-[12px]"
              value={form.filePath}
              placeholder="点击右侧按钮选择本机文件，或直接粘贴绝对路径"
              onChange={(event) => set('filePath', event.target.value)}
            />
            <button type="button" className="btn shrink-0" onClick={() => void pickFile()}>
              选择文件…
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="label">资料名称 *</span>
            <input className="input" value={form.title} onChange={(event) => set('title', event.target.value)} placeholder="例如 KBL-350T 总装图 V2" />
          </label>
          <label>
            <span className="label">文档编号</span>
            <input className="input" value={form.docCode} onChange={(event) => set('docCode', event.target.value)} placeholder="例如 KLD-DWG-350T-001" />
          </label>
          <label>
            <span className="label">资料分类 *</span>
            <select className="input" value={form.category} onChange={(event) => set('category', event.target.value)}>
              {categories.map((item) => (
                <option key={item.id} value={item.name}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">关联产品型号</span>
            <input className="input" value={form.productModel} onChange={(event) => set('productModel', event.target.value)} placeholder="如 KBL-350T 或产品编号，用于与产品档案自动关联" />
          </label>
          <label>
            <span className="label">关联项目</span>
            <input className="input" value={form.projectId} onChange={(event) => set('projectId', event.target.value)} placeholder="项目编号或项目名称（可留空）" />
          </label>
          <label>
            <span className="label">版本</span>
            <input className="input" value={form.version} onChange={(event) => set('version', event.target.value)} placeholder="如 V1.0 / A / 2026-12" />
          </label>
          <label>
            <span className="label">有效状态</span>
            <select className="input" value={form.status} onChange={(event) => set('status', event.target.value as DocStatus)}>
              <option value="valid">有效</option>
              <option value="void">作废（旧版保留，仅作档案标记）</option>
            </select>
          </label>
          <label>
            <span className="label">文件日期</span>
            <input className="input" value={form.docDate} onChange={(event) => set('docDate', event.target.value)} placeholder="如 2026-12-14（可留空）" />
          </label>
          <label>
            <span className="label">来源</span>
            <input className="input" value={form.source} onChange={(event) => set('source', event.target.value)} placeholder="如 本机归档 / 客户来图 / 供应商" />
          </label>
          <label>
            <span className="label">负责人</span>
            <input className="input" value={form.owner} onChange={(event) => set('owner', event.target.value)} placeholder="资料负责人（可留空）" />
          </label>
          <label className="sm:col-span-2">
            <span className="label">备注</span>
            <textarea
              className="input h-[72px] resize-none py-2"
              value={form.note}
              onChange={(event) => set('note', event.target.value)}
              placeholder="适用范围、替代关系、注意事项等（可留空）"
            />
          </label>
        </div>
        <div className="rounded-ctl border border-line bg-[#0b1b2a] px-3 py-2 text-[11px] leading-5 text-slate-400">
          版本审批流程尚未开放（规划中）：当前「版本 / 有效状态」仅作为档案标记，不提供审批按钮。旧版作废后文件仍保留在原位置，需要清理时可单独选择「移入回收站」。
        </div>
      </div>
    </Modal>
  )
}

/* --------------------------------- 技术档案页签 --------------------------------- */

export default function DocsTab({
  initialDocId,
  initialKeyword
}: {
  initialDocId?: number | null
  initialKeyword?: string
}): JSX.Element {
  const [categories, setCategories] = useState<DocCategory[]>([])
  const [stats, setStats] = useState<TechDocumentStats | null>(null)
  const [keyword, setKeyword] = useState(initialKeyword ?? '')
  const [debouncedKeyword, setDebouncedKeyword] = useState(initialKeyword ?? '')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'void'>('all')
  const [extFilter, setExtFilter] = useState('all')
  const [fileState, setFileState] = useState<'all' | 'exists' | 'missing'>('all')
  const [lifecycle, setLifecycle] = useState<DocLifecycle>('active')
  const [duplicates, setDuplicates] = useState<DuplicateDocumentGroup[] | null>(null)
  const [pageNo, setPageNo] = useState(1)
  const [page, setPage] = useState<TechDocumentPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(initialDocId ?? null)
  const [detail, setDetail] = useState<TechDocument | null>(null)
  const [logs, setLogs] = useState<DocLog[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [checkResult, setCheckResult] = useState<DocIndexCheckResult | null>(null)
  const [busy, setBusy] = useState('')
  const [newCategoryOpen, setNewCategoryOpen] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [editState, setEditState] = useState<{ open: boolean; doc: TechDocument | null }>({ open: false, doc: null })
  const [confirm, setConfirm] = useState<{ type: 'removeIndex' | 'trash' | 'purge'; doc: TechDocument } | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const loadMeta = useCallback(async (): Promise<void> => {
    const [catRes, statRes] = await Promise.all([window.api.documents.categories(), window.api.documents.stats()])
    if (catRes.ok) setCategories(catRes.data)
    if (statRes.ok) setStats(statRes.data)
  }, [])

  const loadList = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setLoading(true)
      const query: TechDocumentQuery = {
        keyword: debouncedKeyword.trim() || undefined,
        category: categoryFilter === 'all' ? undefined : categoryFilter,
        status: statusFilter,
        extGroup: extFilter === 'all' ? undefined : extFilter,
        fileState,
        lifecycle,
        page: pageNo,
        pageSize: 50
      }
      const response = await window.api.documents.list(query)
      if (response.ok) {
        setPage(response.data)
        setListError(null)
      } else {
        setListError(response.error)
      }
      setLoading(false)
    },
    [debouncedKeyword, categoryFilter, statusFilter, extFilter, fileState, lifecycle, pageNo]
  )

  const loadDetail = useCallback(async (id: number): Promise<void> => {
    setDetailLoading(true)
    try {
      const [docRes, logRes] = await Promise.all([window.api.documents.detail(id), window.api.documents.logs(id)])
      if (docRes.ok) {
        setDetail(docRes.data)
        setLogs(logRes.ok ? logRes.data : [])
      } else {
        setDetail(null)
        setLogs([])
        setSelectedId(null)
      }
    } finally {
      setDetailLoading(false)
    }
  }, [])

  // 首次进入：加载分类统计与列表；带 ?doc= 时直接打开对应档案
  useEffect(() => {
    void loadMeta()
    if (initialDocId) void loadDetail(initialDocId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword)
      setPageNo(1)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [keyword])

  useEffect(() => {
    void loadList()
  }, [loadList])

  // 没有选中项时默认打开列表第一条，右侧不留空白
  useEffect(() => {
    if (selectedId === null && page && page.items.length > 0) {
      const firstId = page.items[0].id
      setSelectedId(firstId)
      void loadDetail(firstId)
    }
  }, [page, selectedId, loadDetail])

  const selectDoc = (id: number): void => {
    setSelectedId(id)
    void loadDetail(id)
  }

  const refreshAll = async (keepDetailId?: number | null): Promise<void> => {
    await Promise.all([loadMeta(), loadList(true)])
    const target = keepDetailId ?? selectedId
    if (target) await loadDetail(target)
  }

  const resetFilters = (): void => {
    setKeyword('')
    setCategoryFilter('all')
    setStatusFilter('all')
    setExtFilter('all')
    setFileState('all')
    setLifecycle('active')
    setPageNo(1)
  }

  const checkDuplicates = async (): Promise<void> => {
    setBusy('duplicates')
    try {
      const response = await window.api.documents.duplicates()
      if (!response.ok) {
        toastError(response.error)
        return
      }
      setDuplicates(response.data)
      if (response.data.length === 0) toastSuccess('重复档案检查完成：没有发现同一路径被多次登记')
      else toastError(`发现 ${response.data.length} 组重复档案（同一路径被登记多次），请在下方列表中处理`)
    } finally {
      setBusy('')
    }
  }

  const restoreRemoved = async (doc: TechDocument): Promise<void> => {
    setBusy('restore')
    try {
      const response = await window.api.documents.restoreIndex(doc.id)
      if (!response.ok) {
        toastError(response.error)
        return
      }
      toastSuccess('已恢复档案索引')
      setLifecycle('active')
      await refreshAll(doc.id)
    } finally {
      setBusy('')
    }
  }

  /* -------------------------------- 操作 -------------------------------- */

  const archiveFiles = async (): Promise<void> => {
    const picked = await window.api.documents.pickFiles()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (picked.data.length === 0) return
    setBusy('files')
    try {
      const response = await window.api.documents.archiveFiles(
        picked.data,
        categoryFilter === 'all' ? undefined : categoryFilter
      )
      if (!response.ok) {
        toastError(response.error)
        return
      }
      const { added, skipped, skippedExamples } = response.data
      const extra = skippedExamples.length > 0 ? `（${skippedExamples[0].slice(0, 80)}）` : ''
      if (added === 0) toastError(`没有新增归档：${skipped} 个文件被跳过${extra}`)
      else toastSuccess(`已归档 ${added} 份技术资料${skipped > 0 ? `，跳过 ${skipped} 份${extra}` : ''}；原文件仍在原位置`)
      await Promise.all([loadMeta(), loadList(true)])
    } finally {
      setBusy('')
    }
  }

  const archiveFolder = async (): Promise<void> => {
    const picked = await window.api.documents.pickFolder()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    setBusy('folder')
    try {
      const response = await window.api.documents.archiveFolder(
        picked.data,
        categoryFilter === 'all' ? undefined : categoryFilter
      )
      if (!response.ok) {
        toastError(response.error)
        return
      }
      const { added, skipped, skippedExamples } = response.data
      toastSuccess(
        `文件夹归档完成：新增 ${added} 份，跳过 ${skipped} 份${skippedExamples.length > 0 ? `（${skippedExamples[0].slice(0, 90)}）` : ''}`
      )
      await Promise.all([loadMeta(), loadList(true)])
    } finally {
      setBusy('')
    }
  }

  const runCheckIndex = async (): Promise<void> => {
    setBusy('check')
    try {
      const response = await window.api.documents.checkIndex()
      if (!response.ok) {
        toastError(response.error)
        return
      }
      setCheckResult(response.data)
      await Promise.all([loadMeta(), loadList(true)])
      if (selectedId) await loadDetail(selectedId)
      if (response.data.missing === 0) {
        toastSuccess(`索引检查完成：共 ${response.data.total} 份档案，原文件全部存在`)
      } else {
        toastError(`索引检查完成：发现 ${response.data.missing} 份原文件缺失，请查看上方提示`)
      }
    } finally {
      setBusy('')
    }
  }

  const addCategory = async (): Promise<void> => {
    const value = newCategory.trim()
    if (!value) return
    const response = await window.api.documents.addCategory(value)
    if (!response.ok) {
      toastError(response.error)
      return
    }
    setCategories(response.data)
    setNewCategory('')
    setNewCategoryOpen(false)
    toastSuccess(`已新增资料分类：${value}`)
  }

  const toggleStatus = async (doc: TechDocument): Promise<void> => {
    const next: DocStatus = doc.status === 'valid' ? 'void' : 'valid'
    const response = await window.api.documents.setStatus(doc.id, next)
    if (!response.ok) {
      toastError(response.error)
      return
    }
    toastSuccess(next === 'void' ? '已标记为作废（原文件保留在原位置）' : '已恢复为有效')
    await refreshAll(doc.id)
  }

  const openDoc = async (doc: TechDocument): Promise<void> => {
    const response = await window.api.documents.open(doc.id)
    if (!response.ok) toastError(response.error)
  }

  const revealDoc = async (doc: TechDocument): Promise<void> => {
    const response = await window.api.documents.reveal(doc.id)
    if (!response.ok) toastError(response.error)
  }

  const copyPath = async (doc: TechDocument): Promise<void> => {
    await navigator.clipboard.writeText(doc.filePath)
    toastSuccess('文件路径已复制')
  }

  const runConfirm = async (): Promise<void> => {
    if (!confirm) return
    setConfirmBusy(true)
    try {
      const id = confirm.doc.id
      const response =
        confirm.type === 'removeIndex'
          ? await window.api.documents.removeIndex(id)
          : confirm.type === 'purge'
            ? await window.api.documents.purge(id)
            : await window.api.documents.trash(id)
      if (!response.ok) {
        toastError(response.error)
        setConfirm(null)
        return
      }
      toastSuccess(
        confirm.type === 'removeIndex'
          ? '已移除档案索引（可在「已移除」筛选里恢复），磁盘原文件没有动'
          : confirm.type === 'purge'
            ? '已彻底删除档案记录和操作日志'
            : '原文件已移入系统回收站，并移除档案索引记录'
      )
      setConfirm(null)
      setSelectedId(null)
      setDetail(null)
      setLogs([])
      await Promise.all([loadMeta(), loadList(true)])
    } finally {
      setConfirmBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil((page?.total ?? 0) / (page?.pageSize ?? 50)))
  const hasFilter = keyword.trim() !== '' || categoryFilter !== 'all' || statusFilter !== 'all' || extFilter !== 'all' || fileState !== 'all' || lifecycle !== 'active'
  const missingSet = useMemo(() => new Set((checkResult?.missingItems ?? []).map((item) => item.id)), [checkResult])
  const selectedDetail = detail && detail.id === selectedId ? detail : detailLoading ? null : detail

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* 工具栏 */}
      <div className="tech-panel flex flex-wrap items-center gap-2 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-slate-500">
            共 <span className="num font-medium text-slate-800">{stats?.total ?? 0}</span> 份档案 ·
            有效 <span className="num text-[#7ee2b8]">{stats?.valid ?? 0}</span> ·
            作废 <span className="num text-slate-400">{stats?.void ?? 0}</span> ·
            已移除 <span className="num text-slate-400">{stats?.removed ?? 0}</span> ·
            原文件缺失{' '}
            <span className={`num ${(stats?.missing ?? 0) > 0 ? 'text-[#ff9aa5]' : 'text-[#7ee2b8]'}`}>{stats?.missing ?? 0}</span>
          </span>
          {stats?.lastCheckAt ? (
            <span className="text-[11px] text-slate-400">最近检查 {formatDateTime(stats.lastCheckAt)}</span>
          ) : (
            <span className="chip chip-muted">尚未检查索引</span>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className="btn" disabled={busy !== ''} onClick={() => void archiveFiles()}>
            {busy === 'files' ? '归档中…' : '＋ 添加文件'}
          </button>
          <button type="button" className="btn" disabled={busy !== ''} onClick={() => void archiveFolder()}>
            {busy === 'folder' ? '扫描文件夹…' : '＋ 添加文件夹'}
          </button>
          <button type="button" className="btn" disabled={busy !== ''} onClick={() => void runCheckIndex()}>
            {busy === 'check' ? '检查中…' : '检查索引'}
          </button>
          <button type="button" className="btn" disabled={busy !== ''} onClick={() => void checkDuplicates()}>
            {busy === 'duplicates' ? '检查中…' : '重复档案'}
          </button>
          <button type="button" className="btn-primary" onClick={() => setEditState({ open: true, doc: null })}>
            ＋ 新增归档
          </button>
        </div>
      </div>

      {duplicates && duplicates.length > 0 ? (
        <div className="card space-y-1.5 border-[rgba(242,184,75,0.5)] px-3 py-2.5 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="chip chip-warn">重复档案 {duplicates.length} 组</span>
            <button type="button" className="text-[11px] text-slate-400 hover:text-slate-700" onClick={() => setDuplicates(null)}>
              收起
            </button>
          </div>
          {duplicates.slice(0, 8).map((group) => (
            <div key={group.pathKey} className="rounded-ctl border border-line bg-[#0b1b2a] px-2.5 py-1.5">
              <div className="mono break-all text-[11px] text-slate-600">{group.pathKey}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {group.documents.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="chip chip-muted hover:border-brand"
                    title={`${item.title} · 更新于 ${formatDateTime(item.updatedAt)}`}
                    onClick={() => selectDoc(item.id)}
                  >
                    #{item.id} {item.title}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {duplicates.length > 8 ? <div className="text-[11px] text-slate-400">其余 {duplicates.length - 8} 组未展开</div> : null}
        </div>
      ) : null}

      {/* 索引状态检查结果 */}
      {checkResult ? (
        <div
          className={`card flex flex-wrap items-start gap-2 px-3 py-2.5 text-[12px] ${
            checkResult.missing > 0 ? 'border-[rgba(242,184,75,0.5)]' : 'border-[rgba(49,196,141,0.45)]'
          }`}
        >
          <span className={checkResult.missing > 0 ? 'chip chip-warn' : 'chip chip-ok'}>
            {checkResult.missing > 0 ? `缺失 ${checkResult.missing} 份` : '全部存在'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-slate-700">
              检查时间 {formatDateTime(checkResult.checkedAt)}：共 {checkResult.total} 份档案，原文件存在 {checkResult.exists} 份
              {checkResult.missing > 0 ? `，缺失 ${checkResult.missing} 份（原文件可能被移动、改名或删除，档案仍保留）` : '。'}
            </div>
            {checkResult.missing > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {checkResult.missingItems.slice(0, 12).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="chip chip-danger max-w-[280px] truncate hover:border-[#f06b78]"
                    title={item.filePath}
                    onClick={() => selectDoc(item.id)}
                  >
                    {item.title}
                  </button>
                ))}
                {checkResult.missingItems.length > 12 ? (
                  <span className="text-[11px] text-slate-400">等 {checkResult.missingItems.length} 份，可用上方「原文件状态：缺失」筛选</span>
                ) : null}
              </div>
            ) : null}
          </div>
          <button type="button" className="text-[11px] text-slate-400 hover:text-slate-700" onClick={() => setCheckResult(null)}>
            收起
          </button>
        </div>
      ) : null}

      {/* 三栏主体 */}
      <div className="flex min-h-0 flex-1 gap-3">
        {/* 左：分类导航 */}
        <aside className="tech-panel flex w-[176px] shrink-0 flex-col overflow-hidden">
          <div className="border-b border-line px-3 py-2">
            <div className="section-label">CATEGORIES</div>
            <div className="mt-0.5 text-[12px] font-medium text-primary">资料分类</div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all')
                setPageNo(1)
              }}
              className={`flex w-full items-center justify-between rounded-ctl border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                categoryFilter === 'all' ? 'border-brand/45 bg-brand/10 text-brand' : 'border-transparent text-secondary hover:bg-surface2 hover:text-primary'
              }`}
            >
              <span>全部资料</span>
              <span className="num text-[11px] opacity-80">{stats?.total ?? 0}</span>
            </button>
            {categories.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setCategoryFilter(item.name)
                  setPageNo(1)
                }}
                className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-ctl border px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  categoryFilter === item.name
                    ? 'border-brand/45 bg-brand/10 text-brand'
                    : 'border-transparent text-secondary hover:bg-surface2 hover:text-primary'
                }`}
              >
                <span className="truncate" title={item.name}>
                  {item.name}
                </span>
                <span className="num shrink-0 text-[11px] opacity-80">{item.count}</span>
              </button>
            ))}
          </div>
          <div className="border-t border-line p-2">
            {newCategoryOpen ? (
              <div className="flex gap-1">
                <input
                  className="input h-7 min-w-0 flex-1 px-2 text-[12px]"
                  autoFocus
                  maxLength={20}
                  placeholder="新分类名称"
                  value={newCategory}
                  onChange={(event) => setNewCategory(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void addCategory()
                    if (event.key === 'Escape') setNewCategoryOpen(false)
                  }}
                />
                <button type="button" className="btn-primary h-7 px-2 text-[12px]" onClick={() => void addCategory()}>
                  添加
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="flex h-7 w-full items-center justify-center rounded-ctl border border-dashed border-line text-[12px] text-slate-500 transition-colors hover:border-brand hover:text-brand"
                onClick={() => setNewCategoryOpen(true)}
              >
                ＋ 新建分类
              </button>
            )}
          </div>
        </aside>

        {/* 中：筛选 + 列表 */}
        <div className="tech-panel flex min-w-0 flex-1 flex-col overflow-hidden">
          <FilterBar variant="section">
            <input
              className="input h-8 min-w-[180px] flex-1"
              placeholder="搜索名称 / 编号 / 型号 / 路径 / 负责人 / 备注…"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              aria-label="搜索技术资料"
            />
            <select
              className="input h-8 w-[92px]"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as 'all' | 'valid' | 'void')
                setPageNo(1)
              }}
              aria-label="按有效状态筛选"
            >
              <option value="all">全部状态</option>
              <option value="valid">有效</option>
              <option value="void">已作废</option>
            </select>
            <select
              className="input h-8 w-[118px]"
              value={lifecycle}
              onChange={(event) => {
                setLifecycle(event.target.value as DocLifecycle)
                setPageNo(1)
              }}
              aria-label="按档案状态筛选（生效/已移除）"
            >
              <option value="active">生效档案</option>
              <option value="removed">已移除档案</option>
              <option value="all">全部（含已移除）</option>
            </select>
            <select
              className="input h-8 w-[112px]"
              value={extFilter}
              onChange={(event) => {
                setExtFilter(event.target.value)
                setPageNo(1)
              }}
              aria-label="按文件类型筛选"
            >
              {EXT_FILTERS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <select
              className="input h-8 w-[112px]"
              value={fileState}
              onChange={(event) => {
                setFileState(event.target.value as 'all' | 'exists' | 'missing')
                setPageNo(1)
              }}
              aria-label="按原文件状态筛选"
            >
              <option value="all">原文件全部</option>
              <option value="exists">原文件存在</option>
              <option value="missing">原文件缺失</option>
            </select>
            {hasFilter ? (
              <Button variant="ghost" size="sm" onClick={resetFilters}>
                重置
              </Button>
            ) : null}
          </FilterBar>

          {listError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 text-[12px] text-[#ffb4bc]">
              <span>读取档案列表失败：{listError}</span>
              <button type="button" className="btn h-7" onClick={() => void loadList()}>
                重试
              </button>
            </div>
          ) : null}

          {loading && !page ? (
            <SkeletonRows rows={5} />
          ) : !page || page.total === 0 ? (
            hasFilter || (stats?.total ?? 0) > 0 ? (
              <EmptyState
                title={hasFilter ? '没有符合条件的档案' : '当前分类下没有档案'}
                description="可以调整关键字、状态、类型或原文件状态筛选；也可以点右上角「重置」。"
                action={
                  <button type="button" className="btn" onClick={resetFilters}>
                    重置筛选
                  </button>
                }
              />
            ) : (
              <EmptyState
                title="还没有归档任何技术资料"
                description="点上方「＋ 添加文件」选择 PDF / Word / Excel / PPT / CAD / 图片 / TXT 等资料，或「＋ 添加文件夹」递归登记整个目录。平台只登记文件路径，不复制、不移动、不改名、不删除原文件。"
                action={
                  <div className="flex gap-2">
                    <button type="button" className="btn-primary" onClick={() => void archiveFiles()}>
                      ＋ 添加文件
                    </button>
                    <button type="button" className="btn" onClick={() => void archiveFolder()}>
                      ＋ 添加文件夹
                    </button>
                  </div>
                }
              />
            )
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="data-table w-full min-w-[540px] table-fixed">
                  <thead>
                    <tr>
                      <th>资料名称 / 文档编号</th>
                      <th className="w-[86px]">分类</th>
                      <th className="hidden w-[98px] min-[1560px]:table-cell">关联型号</th>
                      <th className="hidden w-[54px] min-[1560px]:table-cell">版本</th>
                      <th className="w-[110px]">状态</th>
                      <th className="hidden w-[54px] min-[1560px]:table-cell">类型</th>
                      <th className="hidden w-[66px] min-[1560px]:table-cell">大小</th>
                      <th className="w-[140px]">更新时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(page?.items ?? []).map((doc) => {
                      const selected = doc.id === selectedId
                      const missing = !doc.fileExists || missingSet.has(doc.id)
                      return (
                        <tr key={doc.id} data-selected={selected} className="cursor-pointer" onClick={() => selectDoc(doc.id)}>
                          <td>
                            <div className="flex min-w-0 items-center gap-1.5">
                              {missing ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f06b78]" title="原文件缺失" /> : null}
                              <span className="block min-w-0 truncate font-medium text-slate-800" title={doc.title}>
                                {doc.title}
                              </span>
                            </div>
                            <div className="mono mt-0.5 truncate text-[11px] text-slate-400" title={`${doc.docCode ?? '未编号'} · ${doc.filePath}`}>
                              {doc.docCode || '未编号'} · {doc.filePath}
                            </div>
                          </td>
                          <td>
                            <span className="chip chip-cyan block max-w-full truncate" title={doc.category}>
                              {doc.category}
                            </span>
                          </td>
                          <td className="num hidden max-w-[120px] truncate text-slate-600 min-[1560px]:table-cell" title={doc.productModel ?? ''}>
                            {doc.productModel || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="hidden text-slate-600 min-[1560px]:table-cell">{doc.version || <span className="text-slate-400">—</span>}</td>
                          <td>
                            <div className="flex flex-wrap items-center gap-1">
                              {doc.status === 'valid' ? <span className="chip chip-ok whitespace-nowrap">有效</span> : <span className="chip chip-muted whitespace-nowrap">已作废</span>}
                              {missing ? <span className="chip chip-danger whitespace-nowrap">文件缺失</span> : null}
                              {doc.deletedAt ? <span className="chip chip-muted whitespace-nowrap">已移除</span> : null}
                            </div>
                          </td>
                          <td className="mono hidden uppercase text-slate-500 min-[1560px]:table-cell">{doc.fileExt || '—'}</td>
                          <td className="num hidden whitespace-nowrap text-slate-500 min-[1560px]:table-cell">{formatBytes(doc.fileSize)}</td>
                          <td className="num whitespace-nowrap text-[11px] text-slate-500">{formatDateTime(doc.updatedAt)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center gap-3 border-t border-line px-3 py-2 text-[12px] text-slate-500">
                <span>
                  共 <span className="num">{page?.total ?? 0}</span> 份 · 第 {page?.page ?? 1} / {totalPages} 页
                </span>
                <button type="button" className="btn h-7" disabled={(page?.page ?? 1) <= 1} onClick={() => setPageNo((value) => Math.max(1, value - 1))}>
                  上一页
                </button>
                <button type="button" className="btn h-7" disabled={(page?.page ?? 1) >= totalPages} onClick={() => setPageNo((value) => value + 1)}>
                  下一页
                </button>
                <span className="ml-auto text-[11px] text-slate-400">点击任意行查看详情；打开/定位使用系统默认程序</span>
              </div>
            </>
          )}
        </div>

        {/* 右：详情面板 */}
        <aside className="tech-panel w-[318px] shrink-0 overflow-y-auto">
          {detailLoading && !selectedDetail ? (
            <div className="space-y-3 p-4">
              <div className="skeleton h-5 w-3/4" />
              <div className="skeleton h-4 w-1/2" />
              <div className="skeleton h-28 w-full" />
            </div>
          ) : !selectedDetail ? (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
              <div className="text-[13px] text-slate-600">未选择资料</div>
              <div className="text-[12px] leading-5 text-slate-400">点击中间列表中的任意档案，这里显示完整档案信息、原文件索引状态和操作日志。</div>
            </div>
          ) : (
            <div className="space-y-4 p-4">
              <div>
                <div className="section-label">TECHNICAL ARCHIVE · 档案详情</div>
                <div className="mt-1 break-words text-[15px] font-semibold leading-6 text-primary">{selectedDetail.title}</div>
                <div className="mono mt-1 break-all text-[11px] text-slate-400">
                  {selectedDetail.docCode || '未填写文档编号'}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <span className="chip chip-cyan">{selectedDetail.category}</span>
                  {selectedDetail.status === 'valid' ? <span className="chip chip-ok">有效</span> : <span className="chip chip-muted">已作废</span>}
                  {selectedDetail.fileExists ? (
                    <span className="chip chip-ok">索引正常 · 原文件存在</span>
                  ) : (
                    <span className="chip chip-danger">原文件缺失</span>
                  )}
                  <span className="chip chip-muted uppercase">{selectedDetail.fileExt || '文件'}</span>
                  {selectedDetail.version ? <span className="chip chip-blue">版本 {selectedDetail.version}</span> : null}
                  {selectedDetail.deletedAt ? <span className="chip chip-muted">已移除（{formatDateTime(selectedDetail.deletedAt)}）</span> : null}
                </div>
                {selectedDetail.deletedAt ? (
                  <div className="mt-2 rounded-ctl border border-[rgba(45,212,231,0.4)] bg-[rgba(45,212,231,0.07)] px-2.5 py-2 text-[11px] leading-5 text-[#9be9f2]">
                    这条档案已被软移除：档案记录与操作日志仍保留，不会自动清理。可以「恢复索引」重新启用；也可以「彻底删除」永久清理这条记录和日志（不影响磁盘原文件）。
                  </div>
                ) : null}
                {!selectedDetail.fileExists ? (
                  <div className="mt-2 rounded-ctl border border-[rgba(240,107,120,0.4)] bg-[rgba(240,107,120,0.08)] px-2.5 py-2 text-[11px] leading-5 text-[#ffc2c8]">
                    原文件不在登记路径上：可能被移动、改名或删除。档案记录仍然保留；可以把原文件放回原位置后点「重试」，或直接「移除索引」清理这条档案（不影响任何磁盘文件）。
                  </div>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {selectedDetail.deletedAt ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary col-span-2 h-8"
                      disabled={busy !== ''}
                      onClick={() => void restoreRemoved(selectedDetail)}
                    >
                      恢复索引
                    </button>
                    <button
                      type="button"
                      className="btn-danger col-span-2 h-8"
                      title="永久删除这条已移除的档案记录和操作日志，不影响磁盘原文件"
                      onClick={() => setConfirm({ type: 'purge', doc: selectedDetail })}
                    >
                      彻底删除档案记录
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn-primary h-8" disabled={!selectedDetail.fileExists} onClick={() => void openDoc(selectedDetail)}>
                      打开文件
                    </button>
                    <button type="button" className="btn h-8" disabled={!selectedDetail.fileExists} onClick={() => void revealDoc(selectedDetail)}>
                      在文件夹中定位
                    </button>
                    <button type="button" className="btn h-8" onClick={() => void copyPath(selectedDetail)}>
                      复制路径
                    </button>
                    <button type="button" className="btn h-8" onClick={() => setEditState({ open: true, doc: selectedDetail })}>
                      编辑档案
                    </button>
                    <button type="button" className="btn h-8" onClick={() => void toggleStatus(selectedDetail)}>
                      {selectedDetail.status === 'valid' ? '标记作废' : '恢复有效'}
                    </button>
                    <button
                      type="button"
                      className="btn h-8"
                      title="只从有效索引移除，记录仍保留在「已移除档案」里可恢复，磁盘原文件不动"
                      onClick={() => setConfirm({ type: 'removeIndex', doc: selectedDetail })}
                    >
                      移除索引
                    </button>
                    <button
                      type="button"
                      className="btn-danger col-span-2 h-8"
                      title="把原文件移入 Windows 回收站，同时移除档案索引记录"
                      onClick={() => setConfirm({ type: 'trash', doc: selectedDetail })}
                    >
                      移入回收站（删原文件）
                    </button>
                  </>
                )}
              </div>
              <div className="text-[11px] leading-5 text-slate-400">
                「移除索引」是软移除：档案记录保留在「已移除」筛选里可恢复，原文件不动；「移入回收站」会把原文件移入 Windows 回收站（可在回收站还原）并软移除档案，需二次确认。请先确认没有其他项目或软件依赖该文件路径。
              </div>

              <div className="border-t border-line/70 pt-3">
                <div className="mb-2 text-[12px] font-medium text-slate-700">档案信息</div>
                <dl className="grid grid-cols-[78px_1fr] gap-x-2 gap-y-2 text-[12px]">
                  {[
                    ['文档编号', selectedDetail.docCode || '未填写'],
                    ['关联产品型号', selectedDetail.productModel || '未填写'],
                    ['关联项目', selectedDetail.projectId || '未填写'],
                    ['版本', selectedDetail.version || '未填写'],
                    ['有效状态', selectedDetail.status === 'valid' ? '有效' : '作废'],
                    ['文件日期', selectedDetail.docDate || '未填写'],
                    ['文件类型', selectedDetail.fileExt ? selectedDetail.fileExt.toUpperCase() : '未知'],
                    ['文件大小', formatBytes(selectedDetail.fileSize)],
                    ['来源', selectedDetail.source || '未填写'],
                    ['负责人', selectedDetail.owner || '未填写'],
                    ['创建时间', formatDateTime(selectedDetail.createdAt)],
                    ['修改时间', formatDateTime(selectedDetail.updatedAt)],
                    ['最近更新人', selectedDetail.updatedBy || '未记录']
                  ].map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-slate-400">{label}</dt>
                      <dd className={`min-w-0 break-words text-slate-700 ${label.includes('时间') || label === '文件大小' ? 'num' : ''}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3">
                  <div className="text-[11px] text-slate-400">文件路径</div>
                  <div className="mono mt-1 break-all rounded-ctl border border-line bg-[#0b1b2a] px-2.5 py-2 text-[11px] leading-5 text-slate-600">
                    {selectedDetail.filePath}
                  </div>
                </div>
                <div className="mt-3">
                  <div className="text-[11px] text-slate-400">备注</div>
                  <div className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-slate-700">
                    {selectedDetail.note || <span className="text-slate-400">未填写</span>}
                  </div>
                </div>
              <DocV117Panel docId={selectedDetail.id} onChanged={() => void refreshAll(selectedDetail.id)} />
              </div>

              <div className="border-t border-line/70 pt-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-700">操作日志</span>
                  <span className="chip chip-muted">{logs.length} 条</span>
                </div>
                {logs.length === 0 ? (
                  <div className="text-[12px] text-slate-400">暂无日志。</div>
                ) : (
                  <div className="space-y-1.5">
                    {logs.map((log) => (
                      <div key={log.id} className="flex items-start justify-between gap-2 rounded-ctl border border-line bg-[#0b1b2a] px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <span className="text-slate-700">{LOG_ACTION_LABEL[log.action] ?? log.action}</span>
                          {log.detail ? <span className="ml-1.5 text-slate-400">{log.detail}</span> : null}
                          <span className="ml-1.5 text-slate-400">· {log.operator || '本机用户'}</span>
                        </div>
                        <span className="num shrink-0 text-slate-400">{formatDateTime(log.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-ctl border border-dashed border-line px-2.5 py-2 text-[11px] leading-5 text-slate-400">
                版本管理：当前支持版本号与有效 / 作废标记；版本审批流程尚未开放（规划中）。
              </div>
            </div>
          )}
        </aside>
      </div>

      <DocEditModal
        open={editState.open}
        doc={editState.doc}
        categories={categories}
        onClose={() => setEditState({ open: false, doc: null })}
        onSaved={(saved) => {
          setEditState({ open: false, doc: null })
          setSelectedId(saved.id)
          setCheckResult(null)
          void refreshAll(saved.id)
        }}
      />

      {confirm ? (
        <Modal
          open
          title={
            confirm.type === 'removeIndex'
              ? '移除档案索引（保留记录，可恢复，不删原文件）'
              : confirm.type === 'purge'
                ? '彻底删除已移除的档案记录'
                : '移入回收站（会删除原文件）'
          }
          width={540}
          onClose={() => {
            if (!confirmBusy) setConfirm(null)
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={confirmBusy} onClick={() => setConfirm(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={confirmBusy}
                onClick={() => void runConfirm()}
              >
                {confirmBusy ? '处理中…' : confirm.type === 'removeIndex' ? '确认移除索引' : confirm.type === 'purge' ? '确认彻底删除' : '确认移入回收站'}
              </button>
            </>
          }
        >
          <div className="space-y-3 text-[13px] leading-6 text-slate-700">
            <div>
              档案：<span className="font-semibold text-slate-900">{confirm.doc.title}</span>
            </div>
            <div className="mono break-all rounded-ctl border border-line bg-[#0b1b2a] px-3 py-2 text-[11px] leading-5 text-slate-500">
              {confirm.doc.filePath}
            </div>
            {confirm.type === 'removeIndex' ? (
              <div className="rounded-ctl border border-[rgba(45,212,231,0.4)] bg-[rgba(45,212,231,0.07)] px-3 py-2 text-[12px] leading-5 text-[#9be9f2]">
                仅把档案从有效索引里移除（软删除），记录与日志仍保留在「已移除档案」中，可随时恢复；磁盘上的原文件不会移动、改名或删除，之后仍可重新归档。
              </div>
            ) : confirm.type === 'purge' ? (
              <div className="rounded-ctl border border-[rgba(240,107,120,0.45)] bg-[rgba(240,107,120,0.09)] px-3 py-2 text-[12px] leading-5 text-[#ffc2c8]">
                将永久删除这条已移除档案的记录和操作日志，平台内无法撤销。磁盘上的原文件不受影响。
              </div>
            ) : (
              <div className="rounded-ctl border border-[rgba(240,107,120,0.45)] bg-[rgba(240,107,120,0.09)] px-3 py-2 text-[12px] leading-5 text-[#ffc2c8]">
                将把原文件移入 Windows 回收站（可在回收站还原），并软移除这条档案记录（记录仍可在「已移除」里恢复）。如果其他项目、CAD 装配或资料索引仍引用该路径，打开时会找不到文件；不确定时请优先选择「移除索引」。
              </div>
            )}
          </div>
        </Modal>
      ) : null}
    </div>
  )
}