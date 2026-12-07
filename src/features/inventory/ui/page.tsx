import { useEffect, useMemo, useState } from 'react'
import Modal from '@renderer/components/Modal'
import EmptyState from '@renderer/components/EmptyState'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import type { InventoryImportPreview, InventoryItem, InventoryMovement } from '@shared/types'

interface FormState {
  name: string
  spec: string
  unit: string
  qty: string
  note: string
}

type FormKind = 'create' | 'copy' | 'edit'

const EMPTY_FORM: FormState = { name: '', spec: '', unit: '件', qty: '0', note: '' }

function toForm(item: InventoryItem): FormState {
  return {
    name: item.name,
    spec: item.spec,
    unit: item.unit || '件',
    qty: String(item.qty),
    note: item.note ?? ''
  }
}

function parseQty(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : null
}

const MOVEMENT_LABEL: Record<InventoryMovement['kind'], string> = {
  initial: '期初',
  in: '入库',
  out: '出库',
  return: '退回',
  adjust: '调整'
}

const MOVEMENT_BADGE: Record<InventoryMovement['kind'], string> = {
  initial: 'bg-slate-100 text-slate-500',
  in: 'bg-[#eef7f0] text-[#1e7a3f]',
  out: 'bg-[#fdf0ee] text-[#b1352a]',
  return: 'bg-[#eef4fb] text-brand',
  adjust: 'bg-[#fff6e6] text-[#9a6200]'
}

export default function InventoryPage(): JSX.Element {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [formKind, setFormKind] = useState<FormKind>('create')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState<InventoryItem | null>(null)
  const [exporting, setExporting] = useState(false)
  const [openingDir, setOpeningDir] = useState(false)
  const [cleanupPrompt, setCleanupPrompt] = useState<{ file: string; previous: string[] } | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [exportDir, setExportDir] = useState('')
  const [importPreview, setImportPreview] = useState<InventoryImportPreview | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [historyOf, setHistoryOf] = useState<InventoryItem | null>(null)
  const [movements, setMovements] = useState<InventoryMovement[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)

  const load = async (): Promise<void> => {
    setLoading(true)
    const result = await window.api.inventory.list()
    setLoading(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setItems(result.data)
  }

  const loadExportDir = async (): Promise<void> => {
    const result = await window.api.settings.get()
    if (result.ok) setExportDir(result.data.inventoryExportDir)
  }

  const openHistory = async (item: InventoryItem): Promise<void> => {
    setHistoryOf(item)
    setMovements([])
    setHistoryLoading(true)
    const result = await window.api.inventory.movements(item.id, 200)
    setHistoryLoading(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setMovements(result.data)
  }

  useEffect(() => {
    void load()
    void loadExportDir()
  }, [])

  const filtered = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    if (!text) return items
    return items.filter((item) =>
      [item.name, item.spec, item.note ?? ''].some((field) => field.toLowerCase().includes(text))
    )
  }, [items, keyword])

  const totalQty = filtered.reduce((sum, item) => sum + item.qty, 0)
  const sameUnit = filtered.every((item) => (item.unit || '') === (filtered[0]?.unit ?? ''))

  const openCreate = (): void => {
    setFormKind('create')
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  const openEdit = (item: InventoryItem): void => {
    setFormKind('edit')
    setEditingId(item.id)
    setForm(toForm(item))
    setFormOpen(true)
  }

  /** 复制一条：表单原样铺开，名称/规格/数量都能改，保存成一条新的库存 */
  const openCopy = (item: InventoryItem): void => {
    setFormKind('copy')
    setEditingId(null)
    setForm(toForm(item))
    setFormOpen(true)
  }

  const save = async (): Promise<void> => {
    const name = form.name.trim()
    const spec = form.spec.trim()
    if (!name) {
      toastError('材料名称不能为空')
      return
    }
    if (!spec) {
      toastError('材料规格不能为空')
      return
    }
    const qty = parseQty(form.qty)
    if (qty === null) {
      toastError('库存数量要是 0 以上的数字，最多两位小数')
      return
    }
    setSaving(true)
    const result = editingId
      ? await window.api.inventory.update({
          id: editingId,
          name,
          spec,
          unit: form.unit.trim(),
          qty,
          note: form.note.trim() || null
        })
      : await window.api.inventory.create({ name, spec, unit: form.unit.trim(), qty, note: form.note.trim() || undefined })
    setSaving(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(formKind === 'edit' ? '库存已更新' : formKind === 'copy' ? '已复制成一条新库存' : '材料已存入仓库')
    setFormOpen(false)
    await load()
  }

  const remove = async (): Promise<void> => {
    if (!removing) return
    setSaving(true)
    const result = await window.api.inventory.remove(removing.id)
    setSaving(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess('已从库存里删掉，磁盘和采购清单都没动')
    setRemoving(null)
    await load()
  }

  const exportExcel = async (): Promise<void> => {
    setExporting(true)
    const result = await window.api.inventory.exportExcel()
    setExporting(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已导出 ${items.length} 种材料：${result.data.file}`)
    if (result.data.previousFiles.length > 0) {
      setCleanupPrompt({ file: result.data.file, previous: result.data.previousFiles })
    }
  }

  const cleanupOldExports = async (): Promise<void> => {
    if (!cleanupPrompt) return
    setCleaning(true)
    const result = await window.api.inventory.cleanupOldExports(cleanupPrompt.file)
    setCleaning(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`已删除 ${result.data.deleted} 个旧版本，只保留最新导出的文件`)
    setCleanupPrompt(null)
  }

  const openExportDir = async (): Promise<void> => {
    setOpeningDir(true)
    const result = await window.api.inventory.openExportDir()
    setOpeningDir(false)
    if (!result.ok) toastError(result.error)
  }

  const startImport = async (): Promise<void> => {
    setImporting(true)
    const picked = await window.api.inventory.pickImportFile()
    if (!picked.ok) {
      setImporting(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setImporting(false)
      return
    }
    const preview = await window.api.inventory.importPreview(picked.data)
    setImporting(false)
    if (!preview.ok) {
      toastError(preview.error)
      return
    }
    setImportPreview(preview.data)
    setImportOpen(true)
  }

  const applyImport = async (): Promise<void> => {
    if (!importPreview) return
    setImporting(true)
    const result = await window.api.inventory.importApply(importPreview.rows)
    setImporting(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`导入完成：新增 ${result.data.created} 种，更新 ${result.data.updated} 种`)
    setImportOpen(false)
    setImportPreview(null)
    await load()
  }

  const changeExportDir = async (): Promise<void> => {
    const picked = await window.api.settings.pickInventoryDir()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const saved = await window.api.settings.set({ inventoryExportDir: picked.data })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setExportDir(saved.data.inventoryExportDir)
    toastSuccess('库存材料 Excel 保存目录已切换')
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="page-title">库存材料</h1>
        <span className="text-[11px] text-slate-400">
          {items.length} 种材料
          {filtered.length > 0 && sameUnit ? ` · 合计 ${totalQty.toLocaleString()}${filtered[0]?.unit || ''}` : ''}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <input
            className="input h-8 w-[220px]"
            placeholder="搜材料名称、规格或备注"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
          <button type="button" className="btn h-8" disabled={importing} onClick={() => void startImport()}>
            {importing && !importPreview ? '读取中…' : '导入 Excel'}
          </button>
          <button type="button" className="btn h-8" disabled={exporting} onClick={() => void exportExcel()}>
            {exporting ? '导出中…' : '导出 Excel'}
          </button>
          <button type="button" className="btn h-8" disabled={openingDir} onClick={() => void openExportDir()}>
            {openingDir ? '打开中…' : '保存文件夹位置'}
          </button>
          <button type="button" className="btn-primary" onClick={openCreate}>
            ＋ 存入材料
          </button>
        </div>
      </div>

      <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="px-4 py-6 text-[12px] text-slate-400">正在读库存…</div>
        ) : items.length === 0 ? (
          <EmptyState
            title="仓库里还没有材料"
            description="把仓库里剩下的材料数量记在这里。新建采购清单时，软件会按「名称 + 规格」来这里查一次库存，有能用的就弹窗问你要不要先扣库存；不用的话库存不动。"
            action={
              <button type="button" className="btn-primary" onClick={openCreate}>
                存入第一件材料
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState title="没有匹配的材料" description="换个关键词，或清掉搜索再看。" />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[720px] border-collapse">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="th w-[220px]">材料名称</th>
                  <th className="th min-w-[200px]">规格</th>
                  <th className="th w-[80px]">单位</th>
                  <th className="th w-[120px] text-right">库存数量</th>
                  <th className="th min-w-[160px]">备注</th>
                  <th className="th w-[132px] whitespace-nowrap">更新时间</th>
                  <th className="th sticky right-0 z-20 w-[196px] border-l border-l-[#e8ecf3] bg-[#fafbfc]">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => (
                  <tr key={item.id} className="even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                    <td className="td max-w-[220px] truncate font-medium text-slate-700" title={item.name}>
                      {item.name}
                    </td>
                    <td className="td">
                      <span className="line-clamp-2 text-slate-600" title={item.spec}>
                        {item.spec}
                      </span>
                    </td>
                    <td className="td text-slate-500">{item.unit || '—'}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">
                      <span className={item.qty > 0 ? 'font-medium text-[#1e7a3f]' : 'text-slate-400'}>
                        {item.qty.toLocaleString()}
                      </span>
                    </td>
                    <td className="td max-w-[240px] truncate text-slate-500" title={item.note ?? ''}>
                      {item.note || '—'}
                    </td>
                    <td className="td whitespace-nowrap tabular-nums text-slate-500">{formatDateTime(item.updatedAt)}</td>
                    <td className="td sticky right-0 z-10 border-l border-l-[#f0f2f7] bg-white">
                      <div className="flex items-center gap-2 whitespace-nowrap text-[12px]">
                        <button type="button" className="text-brand hover:underline" onClick={() => openEdit(item)}>
                          改数量
                        </button>
                        <button type="button" className="text-brand hover:underline" onClick={() => openCopy(item)}>
                          复制
                        </button>
                        <button type="button" className="text-brand hover:underline" onClick={() => void openHistory(item)}>
                          流水
                        </button>
                        <button
                          type="button"
                          className="text-slate-400 hover:text-red-500 hover:underline"
                          onClick={() => setRemoving(item)}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-relaxed text-slate-400">
        <span>
          只记仓库数量，不碰图纸和采购清单。新建采购清单时会按「名称 + 规格」读一次库存（空格、× 写法会自动归一），
          命中后弹窗让你确认用多少；确认才扣库存，不用则库存不变。单台用料卡里的数量不会被改。
        </span>
        <span className="flex min-w-0 items-center gap-1">
          <span className="shrink-0">Excel 保存到：</span>
          <span className="min-w-0 truncate font-mono text-slate-500" title={exportDir}>
            {exportDir || '—'}
          </span>
          <button type="button" className="shrink-0 text-brand hover:underline" onClick={() => void changeExportDir()}>
            更改目录
          </button>
        </span>
      </div>

      <Modal
        open={formOpen}
        title={formKind === 'edit' ? '改库存数量' : formKind === 'copy' ? '复制库存材料' : '存入库存材料'}
        width={520}
        onClose={() => {
          if (!saving) setFormOpen(false)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={saving} onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void save()}>
              {saving ? '保存中…' : formKind === 'edit' ? '保存' : formKind === 'copy' ? '保存为新库存' : '存入仓库'}
            </button>
          </>
        }
      >
        <div className="grid gap-3">
          {formKind === 'copy' && (
            <div className="rounded border border-line bg-[#f9fafb] px-3 py-2 text-[12px] leading-relaxed text-slate-500">
              已把这条材料的数据带到下面，改名称、规格、数量、备注都能改；保存后是一条新的库存，原来的那条不动。
              名称 + 规格和原来的完全一样会提示重复，改一下规格或名称即可。
            </div>
          )}
          <label>
            <span className="label">材料名称</span>
            <input
              className="input"
              placeholder="如：板件 / 风机 / 喷淋泵"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
            />
          </label>
          <label>
            <span className="label">规格（要和采购清单里的写法一致，空格、× 会自动归一）</span>
            <input
              className="input"
              placeholder="如：2400*1250*1.5"
              value={form.spec}
              onChange={(event) => setForm((prev) => ({ ...prev, spec: event.target.value }))}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="label">单位</span>
              <input
                className="input"
                placeholder="件 / 张 / 米"
                value={form.unit}
                onChange={(event) => setForm((prev) => ({ ...prev, unit: event.target.value }))}
              />
            </label>
            <label>
              <span className="label">库存数量</span>
              <input
                className="input"
                placeholder="0"
                value={form.qty}
                onChange={(event) => setForm((prev) => ({ ...prev, qty: event.target.value }))}
              />
            </label>
          </div>
          <label>
            <span className="label">备注（可选）</span>
            <input
              className="input"
              placeholder="如：三号库靠墙 / 客户退回来的"
              value={form.note}
              onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </label>
        </div>
      </Modal>

      <Modal
        open={removing !== null}
        title="从库存里删掉这条？"
        width={460}
        onClose={() => {
          if (!saving) setRemoving(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={saving} onClick={() => setRemoving(null)}>
              取消
            </button>
            <button type="button" className="btn-danger" disabled={saving} onClick={() => void remove()}>
              {saving ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <div className="text-[12px] leading-relaxed text-slate-600">
          要删的是「{removing?.name} {removing?.spec}」，库存 {removing?.qty}
          {removing?.unit}。只删这条库存记录，磁盘上的文件和已经建好的采购清单都不会动。
        </div>
      </Modal>
      <Modal
        open={importOpen}
        title="导入库存材料 Excel"
        width={720}
        onClose={() => {
          if (!importing) {
            setImportOpen(false)
            setImportPreview(null)
          }
        }}
        footer={
          <>
            <button
              type="button"
              className="btn"
              disabled={importing}
              onClick={() => {
                setImportOpen(false)
                setImportPreview(null)
              }}
            >
              取消
            </button>
            <button type="button" className="btn-primary" disabled={importing} onClick={() => void applyImport()}>
              {importing ? '导入中…' : `确认导入（${importPreview?.rows.length ?? 0} 行）`}
            </button>
          </>
        }
      >
        {importPreview && (
          <div className="grid gap-3">
            <div className="break-all text-[12px] text-slate-500">{importPreview.file}</div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="rounded bg-[#eef7f0] px-2 py-0.5 text-[#1e7a3f]">新增 {importPreview.creates} 种</span>
              <span className="rounded bg-[#fff6e6] px-2 py-0.5 text-[#9a6200]">覆盖已有 {importPreview.updates} 种</span>
              {importPreview.skipped > 0 && (
                <span className="rounded bg-[#fdecec] px-2 py-0.5 text-[#b42318]">跳过 {importPreview.skipped} 行</span>
              )}
              <span className="text-slate-400">覆盖已有的会直接把库存数量改成表里的数</span>
            </div>
            {importPreview.warnings.length > 0 && (
              <div className="rounded border border-[#f3e1c0] bg-[#fffaf0] px-3 py-2 text-[12px] leading-relaxed text-[#8a5a00]">
                {importPreview.warnings.slice(0, 6).map((warning) => (
                  <div key={warning}>{warning}</div>
                ))}
                {importPreview.warnings.length > 6 && <div>……另外 {importPreview.warnings.length - 6} 条提示</div>}
              </div>
            )}
            <div className="max-h-[320px] overflow-auto rounded border border-line">
              <table className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className="th w-[70px]">处理</th>
                    <th className="th">材料名称</th>
                    <th className="th">规格</th>
                    <th className="th w-[80px]">单位</th>
                    <th className="th w-[100px] text-right">库存数量</th>
                    <th className="th w-[180px]">备注</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.rows.map((row, index) => (
                    <tr key={`${row.action}-${row.itemId ?? index}`} className="even:bg-[#fafbfc]">
                      <td className="td">
                        <span
                          className={
                            row.action === 'create'
                              ? 'rounded bg-[#eef7f0] px-1.5 py-0.5 text-[11px] text-[#1e7a3f]'
                              : 'rounded bg-[#fff6e6] px-1.5 py-0.5 text-[11px] text-[#9a6200]'
                          }
                        >
                          {row.action === 'create' ? '新增' : '覆盖'}
                        </span>
                      </td>
                      <td className="td text-slate-700">{row.name}</td>
                      <td className="td text-slate-600">{row.spec}</td>
                      <td className="td text-slate-500">{row.unit || '—'}</td>
                      <td className="td text-right tabular-nums">{row.qty.toLocaleString()}</td>
                      <td className="td max-w-[180px] truncate text-slate-500">{row.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={cleanupPrompt !== null}
        title="导出完成：要删掉旧版本吗？"
        width={560}
        onClose={() => {
          if (!cleaning) setCleanupPrompt(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={cleaning} onClick={() => setCleanupPrompt(null)}>
              保留旧版本
            </button>
            <button type="button" className="btn-danger" disabled={cleaning} onClick={() => void cleanupOldExports()}>
              {cleaning ? '删除中…' : '删除旧版本，只留最新'}
            </button>
          </>
        }
      >
        {cleanupPrompt && (
          <div className="grid gap-3 text-[12px] leading-relaxed text-slate-600">
            <div className="break-all">
              本次已导出：<span className="font-mono text-slate-700">{cleanupPrompt.file}</span>
            </div>
            <div>
              保存目录里还有 <b>{cleanupPrompt.previous.length}</b> 个之前导出的版本：
            </div>
            <div className="max-h-[220px] overflow-auto rounded border border-line bg-[#fafbfc] px-3 py-2 font-mono text-[11px] text-slate-500">
              {cleanupPrompt.previous.map((name) => (
                <div key={name} className="break-all">
                  {name}
                </div>
              ))}
            </div>
            <div>
              点「删除旧版本」只删这些本软件导出的「库存材料-年月日-时分秒.xlsx」，你自己放进这个目录的其他文件不动。
              不想删就点「保留旧版本」。
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={historyOf !== null}
        title={historyOf ? `库存流水 · ${historyOf.name} ${historyOf.spec}` : '库存流水'}
        width={780}
        onClose={() => setHistoryOf(null)}
      >
        {historyLoading ? (
          <div className="py-8 text-center text-[12px] text-slate-400">正在读流水…</div>
        ) : movements.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-slate-400">这条库存还没有变动记录。</div>
        ) : (
          <div className="max-h-[420px] overflow-auto rounded border border-line">
            <table className="w-full border-collapse text-[12px]">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="th w-[140px]">时间</th>
                  <th className="th w-[70px]">类型</th>
                  <th className="th w-[92px] text-right">变动</th>
                  <th className="th w-[132px] text-right">变动前 → 后</th>
                  <th className="th w-[150px]">关联订单</th>
                  <th className="th">备注</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((item) => (
                  <tr key={item.id} className="even:bg-[#fafbfc]">
                    <td className="td whitespace-nowrap tabular-nums text-slate-500">{formatDateTime(item.createdAt)}</td>
                    <td className="td">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] ${MOVEMENT_BADGE[item.kind]}`}>
                        {MOVEMENT_LABEL[item.kind]}
                      </span>
                    </td>
                    <td
                      className={`td whitespace-nowrap text-right tabular-nums ${
                        item.qty > 0 ? 'text-[#1e7a3f]' : item.qty < 0 ? 'text-[#b1352a]' : 'text-slate-400'
                      }`}
                    >
                      {item.qty > 0 ? '+' : ''}
                      {item.qty.toLocaleString()}
                      {item.unit || ''}
                    </td>
                    <td className="td whitespace-nowrap text-right tabular-nums text-slate-500">
                      {item.beforeQty.toLocaleString()} → {item.afterQty.toLocaleString()}
                    </td>
                    <td className="td whitespace-nowrap font-mono text-slate-600">{item.orderCode ?? '—'}</td>
                    <td className="td max-w-[220px] truncate text-slate-500" title={item.note ?? ''}>
                      {item.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
          入库、出库、手工调整、退库都会留一条记录；采购单用掉的库存会带订单号，方便对账和退库。
        </p>
      </Modal>
    </div>
  )
}
