import { useEffect, useMemo, useState } from 'react'
import type { DraftPreviewRow, MaterialCard } from '@shared/types'
import Modal from '@renderer/components/Modal'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { parseQtyInput } from '@features/purchase/main/categories'
import { parseRequirement, sameTower, type RequirementParseResult } from '@features/purchase/ui/requirementParse'
import type { OrderMaterialRow } from '@features/purchase/types'

const PURCHASE_UNITS = ['台', '套', '件', '个', '米', '平方米', '立方米', '公斤', '吨', '张', '根', '组', '块', '批']

const EXCEL_EXTS = new Set(['.xlsx', '.xlsm', '.xls'])

let excelRowSeed = 0
function nextExcelRowKey(): string {
  excelRowSeed += 1
  return `excel-${excelRowSeed}`
}

/** 弹窗里可编辑的一行：单台用量用字符串存，方便输入；确认导入时再转数字并 × 台数 */
interface ExcelEditRow {
  key: string
  category: string
  spec: string
  name: string
  unit: string
  perTower: string
  note: string
}

function toEditRow(row: OrderMaterialRow): ExcelEditRow {
  return {
    key: nextExcelRowKey(),
    category: row.category,
    spec: row.spec,
    name: row.name,
    unit: row.unit,
    perTower: row.perTower === null ? '' : String(row.perTower),
    note: row.note ?? ''
  }
}

export interface RequirementApplyPayload {
  rows: DraftPreviewRow[]
  categories: string[]
  mode: 'replace' | 'append'
  label: string
  targetModel: string
}

interface Props {
  currentModel: string
  currentQty: number
  rows: { category: string }[]
  /** 多塔型窗口用：按目标塔型取那一页签的材料行，缺省用当前页签 */
  rowsForModel?: (model: string) => { category: string }[]
  /** 多塔型窗口用：如果客户点的是另一个塔型，按那个页签的台数算 */
  orderModels?: { model: string; qty: number }[]
  onApply: (payload: RequirementApplyPayload) => void
}

/**
 * 客户要求输入框：
 * 输入时只做本地识别并给提示，不自动弹窗；用户点「读取并核对」后才读单台用料卡、列行确认。
 */
export default function CustomerRequirementPanel({
  currentModel,
  currentQty,
  rows,
  rowsForModel,
  orderModels = [],
  onApply
}: Props): JSX.Element {
  const [cards, setCards] = useState<MaterialCard[]>([])
  const [cardsError, setCardsError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [parsed, setParsed] = useState<RequirementParseResult | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [parsing, setParsing] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<{
    card: MaterialCard
    categories: string[]
    qty: number
    rows: DraftPreviewRow[]
  } | null>(null)
  const [excelOpen, setExcelOpen] = useState(false)
  const [excelBusy, setExcelBusy] = useState(false)
  const [excelFileName, setExcelFileName] = useState('')
  const [excelWarnings, setExcelWarnings] = useState<string[]>([])
  const [excelRows, setExcelRows] = useState<ExcelEditRow[]>([])
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    let alive = true
    void window.api.material.cards().then((result) => {
      if (!alive) return
      if (!result.ok) {
        setCardsError(result.error)
        return
      }
      setCards(result.data)
    })
    return () => {
      alive = false
    }
  }, [])

  // 输入时只解析给提示，不自动弹核对窗；防抖避免每敲一个字都算一遍
  useEffect(() => {
    const value = text.trim()
    if (!value) {
      setParsed(null)
      setSelectedId('')
      setParsing(false)
      setError(null)
      return
    }
    setParsing(true)
    const timer = setTimeout(() => {
      const result = parseRequirement(value, cards)
      setParsed(result)
      setSelectedId(result.card?.id ?? result.candidates[0]?.id ?? '')
      setParsing(false)
      setError(null)
    }, 300)
    return () => clearTimeout(timer)
  }, [text, cards])

  const selectedCard = useMemo(
    () => parsed?.card ?? parsed?.candidates.find((card) => card.id === selectedId) ?? null,
    [parsed, selectedId]
  )

  const targetQty = useMemo(() => {
    if (!selectedCard) return currentQty
    const matched = orderModels.find(
      (item) => sameTower(item.model, selectedCard.towerModel) || sameTower(item.model, currentModel)
    )
    return matched?.qty || currentQty
  }, [selectedCard, orderModels, currentQty, currentModel])

  const countRows = selectedCard && rowsForModel ? rowsForModel(selectedCard.towerModel) : rows
  const existingCount = useMemo(() => {
    const categories = parsed?.categories ?? []
    if (categories.length === 0) return countRows.length
    return countRows.filter((row) => categories.includes(row.category)).length
  }, [parsed, countRows])

  const readAndCheck = async (): Promise<void> => {
    if (!selectedCard) return
    if (!Number.isInteger(targetQty) || targetQty < 1) {
      setError('当前订单台数还没填好，先把台数改成 1 以上的整数')
      return
    }
    setReading(true)
    setError(null)
    const result = await window.api.purchase.previewDraft(selectedCard.towerModel, targetQty)
    setReading(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const categories = parsed?.categories ?? []
    const nextRows =
      categories.length > 0 ? result.data.rows.filter((row) => categories.includes(row.category)) : result.data.rows
    const foundCategories = new Set(nextRows.map((row) => row.category))
    const missing = categories.filter((category) => !foundCategories.has(category))
    if (missing.length > 0) {
      setError(
        `「${selectedCard.towerModel}」这张卡里没有「${missing.join('、')}」材料，先补卡或把组件说法改成卡里已有的名称`
      )
      return
    }
    if (nextRows.length === 0) {
      setError(`「${selectedCard.towerModel}」这张卡里没有材料`)
      return
    }
    setPreview({ card: selectedCard, categories, qty: targetQty, rows: nextRows })
  }

  const apply = (mode: 'replace' | 'append'): void => {
    if (!preview) return
    const label = `${preview.card.towerModel}${
      preview.categories.length > 0 ? ` · ${preview.categories.join('、')}` : ' · 整张卡'
    } · ${preview.qty} 台`
    onApply({
      rows: preview.rows.map((row) => ({ ...row, evidence: `客户要求：${text.trim()}` })),
      categories: preview.categories,
      mode,
      label,
      targetModel: preview.card.towerModel
    })
    setPreview(null)
  }

  const extOf = (filePath: string): string => {
    const dot = filePath.lastIndexOf('.')
    return dot >= 0 ? filePath.slice(dot).toLowerCase() : ''
  }

  /** 拖入 Excel：取真实路径后交给主进程放宽表头解析，成功就打开可编辑核对弹窗 */
  const readDroppedFiles = async (files: File[]): Promise<void> => {
    const paths = window.api.purchase.pathsFromDrop(files)
    const excelPaths = paths.filter((item) => EXCEL_EXTS.has(extOf(item)))
    if (excelPaths.length === 0) {
      toastError('请拖入 Excel 材料表（.xlsx / .xlsm / .xls）')
      return
    }
    if (!Number.isInteger(currentQty) || currentQty < 1) {
      toastError('当前订单台数还没填好，先把台数改成 1 以上的整数')
      return
    }
    setExcelBusy(true)
    const result = await window.api.purchase.readMaterialExcel(excelPaths[0])
    setExcelBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setExcelFileName(result.data.fileName)
    setExcelWarnings(result.data.warnings)
    setExcelRows(result.data.rows.map(toEditRow))
    setExcelOpen(true)
  }

  const patchExcelRow = (key: string, patch: Partial<ExcelEditRow>): void => {
    setExcelRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const addExcelRow = (): void => {
    setExcelRows((prev) => [
      ...prev,
      {
        key: nextExcelRowKey(),
        category: '自定义材料',
        spec: '',
        name: '',
        unit: '件',
        perTower: '',
        note: ''
      }
    ])
  }

  const removeExcelRow = (key: string): void => {
    setExcelRows((prev) => prev.filter((row) => row.key !== key))
  }

  /** 确认导入：单台用量 × 当前台数算成总量，沿用现有追加/替换方式写回本单材料 */
  const applyExcel = (mode: 'replace' | 'append'): void => {
    const rows: DraftPreviewRow[] = []
    for (let index = 0; index < excelRows.length; index += 1) {
      const row = excelRows[index]
      const spec = row.spec.trim()
      const name = row.name.trim()
      if (!spec && !name) {
        toastError(`第 ${index + 1} 行规格和名称都没填`)
        return
      }
      const parsed = parseQtyInput(row.unit, row.perTower)
      if (parsed.error) {
        toastError(`第 ${index + 1} 行：${parsed.error}`)
        return
      }
      if (parsed.value <= 0) {
        toastError(`第 ${index + 1} 行数量要大于 0`)
        return
      }
      const qty = Math.round(parsed.value * currentQty * 1000) / 1000
      const category = row.category.trim() || '自定义材料'
      rows.push({
        category,
        name: name || category || spec,
        spec,
        unit: row.unit.trim() || '件',
        qty,
        evidence: `客户表格：${excelFileName} 单台 ${parsed.value} × ${currentQty} 台`,
        note: row.note.trim() || null,
        materialId: null
      })
    }
    if (rows.length === 0) {
      toastError('清单里没有可导入的行')
      return
    }
    const categories = Array.from(new Set(rows.map((item) => item.category)))
    onApply({
      rows,
      categories,
      mode,
      label: `客户表格 ${excelFileName} · ${rows.length} 行 · ${currentQty} 台`,
      targetModel: currentModel
    })
    setExcelOpen(false)
    setExcelRows([])
    setExcelWarnings([])
  }

  const copyModel = async (): Promise<void> => {
    const model = parsed?.modelHint
    if (!model) return
    try {
      await navigator.clipboard.writeText(model)
      toastSuccess(`型号已复制：${model}`)
    } catch {
      toastError(`复制失败，请手动记下型号：${model}`)
    }
  }

  return (
    <>
      <div
        className={`rounded border px-3 py-2 ${dragOver ? 'border-brand bg-[#f4f7ff]' : 'border-line bg-[#fafbfc]'}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragOver(false)
          void readDroppedFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-medium text-slate-700">客户要求（自动识别）</div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              例如「使用 600T 的冷却器和弯头材料」；可点名多个组件，识别到后点「读取并核对」才弹窗。
            </div>
          </div>
          {cardsError ? <span className="text-[11px] text-[#a8392c]">卡列表读取失败：{cardsError}</span> : null}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            className="input h-8 min-w-0 flex-1 text-[12px]"
            value={text}
            placeholder="粘贴或输入客户要求，如：使用 600T 的冷却器和弯头材料"
            onChange={(event) => setText(event.target.value)}
          />
          {/* 不需要按钮：输入即识别；这个位置只显示状态，读取/核对在下面 */}
          <span className="flex w-[86px] items-center justify-center text-[11px] text-slate-400">
            {parsing ? '识别中…' : selectedCard ? '已识别' : '等待输入'}
          </span>
        </div>
        <div className="mt-1.5 text-[11px] text-slate-400">
          也可把 Excel 材料表（.xlsx / .xlsm / .xls）直接拖到本面板，核对修改后再导入本单。
        </div>

        {parsed && parsed.message && !selectedCard ? (
          <div className="mt-2 rounded border border-[#eccfca] bg-[#fdf4f3] px-2.5 py-2 text-[12px] text-[#a8392c]">
            <div>{parsed.message}</div>
            {parsed.modelHint ? (
              <button type="button" className="btn mt-1 h-7 px-2 text-[11px]" onClick={() => void copyModel()}>
                复制型号 {parsed.modelHint}
              </button>
            ) : null}
          </div>
        ) : null}

        {selectedCard ? (
          <div className="mt-2 rounded border border-[#cfe3d0] bg-[#f4faf5] px-2.5 py-2 text-[12px] text-[#2f6b3a]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                识别到 <b>{selectedCard.towerModel}</b>
                {parsed?.categories.length ? ` · ${parsed.categories.join('、')}` : ' · 整张卡'}
              </span>
              <span className="text-[11px] text-[#5b8264]">
                按当前订单 {targetQty} 台算；会替换 {existingCount} 行
                {parsed?.categories.length ? `（其他组件不动）` : ''}
              </span>
            </div>
            {parsed && parsed.candidates.length > 1 ? (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="text-[11px] text-[#5b8264]">同吨位有多张卡：</span>
                {parsed.candidates.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    className={`rounded border px-1.5 py-0.5 text-[11px] ${
                      selectedId === card.id ? 'border-[#2f6b3a] text-[#2f6b3a]' : 'border-[#cfe3d0] text-[#5b8264]'
                    }`}
                    onClick={() => setSelectedId(card.id)}
                  >
                    {card.towerModel}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mt-1.5 flex items-center gap-2">
              <button
                type="button"
                className="btn h-7 px-2 text-[12px]"
                disabled={reading}
                onClick={() => void readAndCheck()}
              >
                {reading ? '读取中…' : '读取并核对'}
              </button>
              {currentModel ? <span className="text-[11px] text-slate-400">当前页签：{currentModel}</span> : null}
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mt-2 rounded border border-[#eccfca] bg-[#fdf4f3] px-2.5 py-2 text-[12px] text-[#a8392c]">
            {error}
          </div>
        ) : null}
      </div>

      <Modal
        open={preview !== null}
        title="读取并核对 · 客户要求"
        width={760}
        onClose={() => setPreview(null)}
        footer={
          preview ? (
            <>
              <button type="button" className="btn" onClick={() => setPreview(null)}>
                取消
              </button>
              <button type="button" className="btn" onClick={() => apply('append')}>
                追加到本单
              </button>
              <button type="button" className="btn-primary" onClick={() => apply('replace')}>
                {preview.categories.length > 0
                  ? `替换本单 ${preview.categories.join('、')} 材料`
                  : '替换整张卡材料'}
              </button>
            </>
          ) : null
        }
      >
        {preview ? (
          <div className="space-y-3">
            <div className="rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
              读取 <b>{preview.card.towerModel}</b> 单台用料卡，按当前订单 <b>{preview.qty} 台</b> 计算；
              {preview.categories.length > 0 ? (
                <>
                  只替换当前订单的 <b>{preview.categories.join('、')}</b> 行（原单 {existingCount} 行），其他组件原样保留。
                </>
              ) : (
                <>没点名组件，下面列出整张卡；确认后会替换当前订单全部材料。</>
              )}
            </div>
            <div className="max-h-[46vh] overflow-auto rounded border border-line">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th w-[92px]">组件</th>
                    <th className="th w-[210px]">规格</th>
                    <th className="th">名称</th>
                    <th className="th w-[80px] text-center">数量</th>
                    <th className="th w-[64px] text-center">单位</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row, index) => (
                    <tr key={`${row.category}-${row.spec}-${index}`}>
                      <td className="td text-[12px]">{row.category}</td>
                      <td className="td text-[12px]">{row.spec}</td>
                      <td className="td text-[12px]">{row.name}</td>
                      <td className="td text-center text-[12px] font-medium">{row.qty}</td>
                      <td className="td text-center text-[12px]">{row.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[11px] leading-5 text-slate-400">
              共 {preview.rows.length}{' '}
              行。确认后只改当前这张订单，不回写单台用料卡；替换前会保留快照，可点「撤销替换」。
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={excelOpen}
        title="导入材料表 · 核对修改"
        width={760}
        onClose={() => {
          setExcelOpen(false)
          setExcelRows([])
          setExcelWarnings([])
        }}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setExcelOpen(false)
                setExcelRows([])
                setExcelWarnings([])
              }}
            >
              取消
            </button>
            <button type="button" className="btn" disabled={excelBusy} onClick={() => applyExcel('append')}>
              追加到本单
            </button>
            <button type="button" className="btn-primary" disabled={excelBusy} onClick={() => applyExcel('replace')}>
              替换本单材料
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
            来自 <b>{excelFileName}</b>；按当前订单 <b>{currentQty} 台</b> 计算，导入数量 = 单台用量 × {currentQty} 台。下面每行可改，确认后写回本单材料，不回写单台用料卡。
          </div>

          {excelWarnings.length > 0 ? (
            <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              {excelWarnings.map((warning, index) => (
                <div key={index}>{warning}</div>
              ))}
            </div>
          ) : null}

          <div className="max-h-[46vh] overflow-auto rounded border border-line">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th w-[110px]">组件</th>
                  <th className="th w-[190px]">规格</th>
                  <th className="th">名称</th>
                  <th className="th w-[90px] text-center">单台用量</th>
                  <th className="th w-[80px] text-center">单位</th>
                  <th className="th w-[46px]"></th>
                </tr>
              </thead>
              <tbody>
                {excelRows.length === 0 ? (
                  <tr>
                    <td className="td text-center text-[12px] text-slate-400" colSpan={6}>
                      清单里还没有行，点下面「添加一行」补上
                    </td>
                  </tr>
                ) : (
                  excelRows.map((row, index) => (
                    <tr key={row.key}>
                      <td className="p-1">
                        <input
                          className="input h-7 w-full px-1 text-[12px]"
                          value={row.category}
                          placeholder="组件"
                          onChange={(event) => patchExcelRow(row.key, { category: event.target.value })}
                        />
                      </td>
                      <td className="p-1">
                        <input
                          className="input h-7 w-full px-1 text-[12px]"
                          value={row.spec}
                          placeholder={`第 ${index + 1} 行规格`}
                          onChange={(event) => patchExcelRow(row.key, { spec: event.target.value })}
                        />
                      </td>
                      <td className="p-1">
                        <input
                          className="input h-7 w-full px-1 text-[12px]"
                          value={row.name}
                          placeholder="可不填，默认跟组件同名"
                          onChange={(event) => patchExcelRow(row.key, { name: event.target.value })}
                        />
                      </td>
                      <td className="p-1">
                        <input
                          className="input h-7 w-full px-1 text-center text-[12px]"
                          inputMode="decimal"
                          value={row.perTower}
                          placeholder="单台用量"
                          onChange={(event) => patchExcelRow(row.key, { perTower: event.target.value })}
                        />
                      </td>
                      <td className="p-1">
                        <select
                          className="input h-7 w-full px-1 text-[12px]"
                          value={PURCHASE_UNITS.includes(row.unit) ? row.unit : ''}
                          onChange={(event) => patchExcelRow(row.key, { unit: event.target.value })}
                        >
                          {!PURCHASE_UNITS.includes(row.unit) ? <option value="">{row.unit || '未填'}</option> : null}
                          {PURCHASE_UNITS.map((unit) => (
                            <option key={unit} value={unit}>
                              {unit}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1 text-center">
                        <button
                          type="button"
                          className="text-[11px] text-[#a8392c] hover:underline"
                          onClick={() => removeExcelRow(row.key)}
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn h-7 px-2 text-[12px]" onClick={addExcelRow}>
              ＋ 添加一行
            </button>
            <span className="text-[11px] text-slate-400">共 {excelRows.length} 行</span>
          </div>
        </div>
      </Modal>
    </>
  )
}
