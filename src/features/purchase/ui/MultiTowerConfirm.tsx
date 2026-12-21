import { Fragment, useEffect, useRef, useState } from 'react'
import type {
  AnalysisCandidate,
  CadFileOption,
  DraftRowInput,
  DraftPreviewRow,
  Project,
  PurchaseGroup,
  PurchaseTower
} from '@shared/types'
import Modal from '@renderer/components/Modal'
import { askConfirm } from '@renderer/store/confirmStore'
import { parseQtyInput, unitOfCategory } from '@features/purchase/main/categories'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import CustomerRequirementPanel from '@features/purchase/ui/CustomerRequirementPanel'
import { sameTower } from '@features/purchase/ui/requirementParse'
import { usePurchaseStore } from '@features/purchase/ui/store'

const MULTI_TOWER_TARGET = {
  path: '/bom',
  anchorId: 'multi-tower',
  label: '采购清单 · 多塔确认窗口'
}
const MULTI_TOWER_QTY_TARGET = {
  path: '/bom',
  anchorId: 'multi-tower-qty',
  label: '采购清单 · 多塔确认窗口 · 台数'
}

interface DraftRowEdit {
  key: string
  category: string
  spec: string
  name: string
  unit: string
  qty: string
  note: string
  materialId: string
  evidence: string
  baseline: string
}

let rowSeed = 0
function nextRowKey(): string {
  rowSeed += 1
  return `multi-${rowSeed}`
}

function rowSignature(row: { spec: string; name: string; unit: string; qty: string }): string {
  return [row.spec, row.name, row.unit, row.qty].join('\u0001')
}

function toRowEdit(row: DraftPreviewRow): DraftRowEdit {
  const edit: DraftRowEdit = {
    key: nextRowKey(),
    category: row.category,
    spec: row.spec,
    name: row.name,
    unit: row.unit,
    qty: String(row.qty),
    note: row.note ?? '',
    materialId: row.materialId ?? '',
    evidence: row.evidence,
    baseline: ''
  }
  edit.baseline = rowSignature(edit)
  return edit
}

function groupListFor(groups: PurchaseGroup[], rows: { category: string }[]): PurchaseGroup[] {
  const list: PurchaseGroup[] = []
  const known = new Set<string>()
  for (const group of groups) {
    if (known.has(group.key)) continue
    known.add(group.key)
    list.push({ ...group })
  }
  for (const row of rows) {
    if (known.has(row.category)) continue
    known.add(row.category)
    list.push({ key: row.category, name: row.category })
  }
  return list
}

function groupsWithNotes(groups: PurchaseGroup[], notes: Record<string, string>): PurchaseGroup[] {
  return groups.map((group) => {
    const note = notes[group.key]?.trim()
    return note ? { ...group, note } : { key: group.key, name: group.name }
  })
}

const PURCHASE_UNITS = ['台', '套', '件', '个', '米', '平方米', '立方米', '公斤', '吨', '张', '根', '组', '块', '批']

/** 手工加行默认落到「自定义材料」，不再默认板件（与单塔建单页一致） */
const CUSTOM_MATERIAL_CATEGORY = '自定义材料'

interface TowerTab {
  model: string
  qty: string
  rows: DraftRowEdit[]
  groups: PurchaseGroup[]
  cardModel: string
  rowsLoadedFor: { model: string; qty: number; rowCount: number } | null
  cadCandidates: CadFileOption[]
  cadSelected: string[]
  cadLoading: boolean
  busy: boolean
  error: string | null
  note: { tone: 'ok' | 'warn'; text: string } | null
  /** 客户要求替换前的本塔材料快照，给一次撤销机会 */
  requirementUndo: { rows: DraftRowEdit[]; label: string } | null
}

function hasEdits(tab: TowerTab): boolean {
  if (tab.rowsLoadedFor && tab.rows.length !== tab.rowsLoadedFor.rowCount) return true
  return tab.rows.some((row) => rowSignature(row) !== row.baseline)
}

interface Props {
  analysis: AnalysisCandidate
  projects: Project[]
  initialCustomer: string
  initialProjectId: string
  onClose: () => void
}

export default function MultiTowerConfirm({
  analysis,
  projects,
  initialCustomer,
  initialProjectId,
  onClose
}: Props): JSX.Element {
  const { savePreview, saveMultiPreview, exportToDir } = usePurchaseStore()
  const towers = analysis.towers ?? []
  const [tabs, setTabs] = useState<TowerTab[]>([])
  const [active, setActive] = useState(0)
  const [customer, setCustomer] = useState(initialCustomer)
  const [projectId, setProjectId] = useState(initialProjectId)
  const [mode, setMode] = useState<'merge' | 'split'>('merge')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ label: string; paths: string[] } | null>(null)
  const [mergeSavedId, setMergeSavedId] = useState<string | null>(null)
  const [savedAny, setSavedAny] = useState(false)
  const splitSaved = useRef<Map<string, string>>(new Map())
  const mergeSavedSig = useRef<string | null>(null)
  const splitSavedSig = useRef<Map<string, string>>(new Map())
  const builtFor = useRef('')
  /** 组件备注按订单级保存：同一组件在合并订单里只有一条，切塔型时显示同一份 */
  const [groupNotes, setGroupNotes] = useState<Record<string, string>>({})

  const activeTab = tabs[active]

  const patchTab = (model: string, patch: Partial<TowerTab>): void => {
    setTabs((prev) => prev.map((tab) => (tab.model === model ? { ...tab, ...patch } : tab)))
  }

  const loadTab = async (model: string, qty: number): Promise<boolean> => {
    patchTab(model, { busy: true, error: null, note: null })
    const res = await window.api.purchase.previewDraft(model, qty)
    if (!res.ok) {
      patchTab(model, { busy: false, error: res.error, rows: [], rowsLoadedFor: null })
      return false
    }
    patchTab(model, {
      busy: false,
      error: null,
      rows: res.data.rows.map(toRowEdit),
      groups: res.data.groups,
      cardModel: res.data.cardModel,
      rowsLoadedFor: { model, qty, rowCount: res.data.rows.length }
    })
    setGroupNotes((prev) => {
      const next = { ...prev }
      for (const group of res.data.groups) {
        if (next[group.key] === undefined) next[group.key] = group.note ?? ''
      }
      return next
    })
    return true
  }

  const loadCad = async (model: string): Promise<void> => {
    const res = await window.api.purchase.cadCandidates(model)
    if (!res.ok) {
      patchTab(model, { cadLoading: false })
      return
    }
    patchTab(model, {
      cadLoading: false,
      cadCandidates: res.data,
      cadSelected: res.data.map((file) => file.path)
    })
  }

  // 打开窗口时按识别到的每个塔型各算一遍材料；只算不存
  useEffect(() => {
    const key = analysis.files.map((file) => file.path).join('|')
    if (builtFor.current === key) return
    builtFor.current = key
    setGroupNotes(analysis.groupNotes ?? {})
    const initial: TowerTab[] = towers.map((tower) => ({
      model: tower.model,
      qty: String(tower.qty),
      rows: [],
      groups: [],
      cardModel: '',
      rowsLoadedFor: null,
      cadCandidates: [],
      cadSelected: [],
      cadLoading: true,
      busy: true,
      error: null,
      note: null,
      requirementUndo: null
    }))
    setTabs(initial)
    setActive(0)
    for (const tower of towers) {
      void loadTab(tower.model, tower.qty)
      void loadCad(tower.model)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis])

  // 台数改了自动按「单台用料 × 新台数」重算当前塔型；有手改就不静默覆盖
  useEffect(() => {
    if (!activeTab || activeTab.busy) return
    const qty = Number(activeTab.qty.trim())
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) return
    if (!activeTab.rowsLoadedFor || activeTab.rowsLoadedFor.qty === qty) return
    if (activeTab.rowsLoadedFor.model !== activeTab.model) return
    if (hasEdits(activeTab)) {
      const text = `台数已改为 ${qty} 台；这台塔的材料里有手工修改，没有自动覆盖，点「按单台用料重算」可按新台数重算`
      if (activeTab.note?.text !== text) patchTab(activeTab.model, { note: { tone: 'warn', text } })
      return
    }
    const timer = setTimeout(() => {
      void loadTab(activeTab.model, qty).then((ok) => {
        if (ok) {
          patchTab(activeTab.model, {
            note: { tone: 'ok', text: `台数已改为 ${qty} 台，材料数量已按对应台数自动修改` }
          })
        }
      })
    }, 450)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.model, activeTab?.qty, activeTab?.busy, activeTab?.rowsLoadedFor?.qty, activeTab?.rows.length])

  const updateRow = (key: string, patch: Partial<DraftRowEdit>): void => {
    if (!activeTab) return
    patchTab(activeTab.model, {
      rows: activeTab.rows.map((row) => (row.key === key ? { ...row, ...patch } : row))
    })
  }

  const addRow = (): void => {
    if (!activeTab) return
    const category = CUSTOM_MATERIAL_CATEGORY
    patchTab(activeTab.model, {
      rows: [
        ...activeTab.rows,
        {
          key: nextRowKey(),
          category,
          spec: '',
          name: '',
          unit: unitOfCategory(category) ?? '件',
          qty: '1',
          note: '',
          materialId: '',
          evidence: '本单手工录入',
          baseline: ''
        }
      ]
    })
  }

  const removeRow = (key: string): void => {
    if (!activeTab) return
    patchTab(activeTab.model, { rows: activeTab.rows.filter((row) => row.key !== key) })
  }

  const applyRequirement = (payload: {
    rows: DraftPreviewRow[]
    categories: string[]
    mode: 'replace' | 'append'
    label: string
    targetModel: string
  }): void => {
    const targetIndex = tabs.findIndex(
      (tab) =>
        tab.model.trim().toUpperCase() === payload.targetModel.trim().toUpperCase() ||
        sameTower(tab.model, payload.targetModel)
    )
    const target = targetIndex >= 0 ? tabs[targetIndex] : activeTab
    if (!target) return
    const additions = payload.rows.map(toRowEdit)
    let nextRows = target.rows
    if (payload.mode === 'append') {
      nextRows = [...target.rows, ...additions]
    } else if (payload.categories.length === 0) {
      // 没点名组件时才会替换整张卡；用户已确认优先只替换点名的组件
      nextRows = additions
    } else {
      const targets = new Set(payload.categories)
      const first = target.rows.findIndex((row) => targets.has(row.category))
      if (first < 0) {
        nextRows = [...target.rows, ...additions]
      } else {
        const before = target.rows.slice(0, first).filter((row) => !targets.has(row.category))
        const after = target.rows.slice(first + 1).filter((row) => !targets.has(row.category))
        nextRows = [...before, ...additions, ...after]
      }
    }
    patchTab(target.model, {
      rows: nextRows,
      requirementUndo: { rows: target.rows, label: payload.label }
    })
    if (targetIndex >= 0) setActive(targetIndex)
  }

  const toggleCad = (path: string, checked: boolean): void => {
    if (!activeTab) return
    const next = checked
      ? Array.from(new Set([...activeTab.cadSelected, path]))
      : activeTab.cadSelected.filter((item) => item !== path)
    patchTab(activeTab.model, { cadSelected: next })
  }

  const pickMoreCad = async (): Promise<void> => {
    if (!activeTab) return
    const res = await window.api.purchase.pickCadFiles()
    if (!res.ok) {
      toastError(res.error, MULTI_TOWER_TARGET)
      return
    }
    if (res.data.length === 0) return
    const candidates = [...activeTab.cadCandidates]
    for (const file of res.data) {
      if (!candidates.some((item) => item.path === file.path)) candidates.push(file)
    }
    patchTab(activeTab.model, {
      cadCandidates: candidates,
      cadSelected: Array.from(new Set([...activeTab.cadSelected, ...res.data.map((file) => file.path)]))
    })
  }

  const rowsForSave = (tab: TowerTab): DraftRowInput[] | null => {
    const qty = Number(tab.qty.trim() || '0')
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
      toastError(`「${tab.model}」的台数要填 1–1000 的整数`, MULTI_TOWER_QTY_TARGET)
      return null
    }
    if (tab.rows.length === 0) {
      toastError(`「${tab.model}」还没有材料行`, MULTI_TOWER_TARGET)
      return null
    }
    const rows: DraftRowInput[] = []
    for (const [index, row] of tab.rows.entries()) {
      const unit = row.unit.trim() || '件'
      const parsed = parseQtyInput(unit, row.qty)
      if (parsed.error) {
        toastError(`「${tab.model}」第 ${index + 1} 行：${parsed.error}`, MULTI_TOWER_TARGET)
        return null
      }
      if (parsed.value <= 0) {
        toastError(`「${tab.model}」第 ${index + 1} 行数量要大于 0`, MULTI_TOWER_TARGET)
        return null
      }
      const spec = row.spec.trim()
      if (!spec) {
        toastError(`「${tab.model}」第 ${index + 1} 行规格没填`, MULTI_TOWER_TARGET)
        return null
      }
      rows.push({
        category: row.category,
        name: row.name.trim() || row.category,
        spec,
        unit,
        qty: parsed.value,
        towerModel: tab.model,
        evidence:
          rowSignature(row) === row.baseline
            ? row.evidence
            : row.evidence === '本单手工录入'
              ? '本单手工录入'
              : '本单手工调整',
        note: row.note.trim() || undefined
      })
    }
    return rows
  }

  const saveAndExport = async (): Promise<void> => {
    if (tabs.some((tab) => tab.busy)) {
      toastError('还有塔型在算材料，等算完再保存', MULTI_TOWER_TARGET)
      return
    }
    const plans: { tower: PurchaseTower; rows: DraftRowInput[]; groups: PurchaseGroup[] }[] = []
    for (const tab of tabs) {
      const rows = rowsForSave(tab)
      if (!rows) return
      plans.push({
        tower: { model: tab.model, qty: Number(tab.qty) },
        rows,
        groups: groupsWithNotes(groupListFor(tab.groups, tab.rows), groupNotes)
      })
    }
    const sourceFiles = analysis.files.map((file) => file.path)
    const note = analysis.notes.join('；') || undefined
    const common = {
      customer: customer.trim() || undefined,
      projectId: projectId || null,
      note,
      sourceFiles
    }
    const signatureFor = (plan: { tower: PurchaseTower; rows: DraftRowInput[] }): string =>
      JSON.stringify({ common, plan })
    const mergeSignature = JSON.stringify({ common, plans })
    setSaving(true)
    try {
      if (mode === 'merge') {
        let orderId = mergeSavedId
        if (orderId && mergeSavedSig.current !== mergeSignature) {
          toastError(
            '这张多塔型清单已经保存成订单，保存后又改了台数、材料或抬头；不能再用旧订单导出。请去订单详情里改，或者关闭窗口重新建单。',
            MULTI_TOWER_TARGET
          )
          return
        }
        if (!orderId) {
          const detail = await saveMultiPreview({
            ...common,
            model: plans.map((plan) => `${plan.tower.model} ${plan.tower.qty}台`).join(' + '),
            towerQty: plans.reduce((sum, plan) => sum + plan.tower.qty, 0),
            towers: plans.map((plan) => plan.tower),
            rows: plans.flatMap((plan) => plan.rows),
            groups: groupsWithNotes(
              groupListFor(
                tabs.flatMap((tab) => tab.groups),
                tabs.flatMap((tab) => tab.rows)
              ),
              groupNotes
            )
          })
          if (!detail) return
          orderId = detail.order.id
          setMergeSavedId(orderId)
          mergeSavedSig.current = mergeSignature
          setSavedAny(true)
        }
        const exported = await exportToDir(orderId, Array.from(new Set(tabs.flatMap((tab) => tab.cadSelected))))
        if (!exported) {
          toastError('合并清单已保存，但 Excel 没写出去：关掉正打开的文件后再点保存', MULTI_TOWER_TARGET)
          return
        }
        const paths = [exported.dir, ...(exported.files ?? [exported.file])]
        setDone({ label: `合并订单 ${plans.length} 个塔型，各 1 份 Excel`, paths })
        toastSuccess(`已合并保存并导出 ${plans.length} 份塔型 Excel`)
      } else {
        const paths: string[] = []
        for (const plan of plans) {
          const planSignature = signatureFor(plan)
          let orderId = splitSaved.current.get(plan.tower.model)
          if (orderId && splitSavedSig.current.get(plan.tower.model) !== planSignature) {
            toastError(
              `「${plan.tower.model}」已经保存成订单，保存后又改了台数、材料或抬头；不能再用旧订单导出。请去订单详情里改，或者关闭窗口重新建单。`,
              MULTI_TOWER_TARGET
            )
            return
          }
          if (!orderId) {
            const detail = await savePreview({
              ...common,
              model: plan.tower.model,
              towerQty: plan.tower.qty,
              rows: plan.rows,
              groups: plan.groups
            })
            if (!detail) return
            orderId = detail.order.id
            splitSaved.current.set(plan.tower.model, orderId)
            splitSavedSig.current.set(plan.tower.model, planSignature)
            setSavedAny(true)
          }
          const tab = tabs.find((item) => item.model === plan.tower.model)
          const exported = await exportToDir(orderId, tab?.cadSelected ?? [])
          if (!exported) {
            toastError(`「${plan.tower.model}」订单已保存，但 Excel 没写出去：关掉文件后再点保存`, MULTI_TOWER_TARGET)
            return
          }
          paths.push(exported.dir, ...(exported.files ?? [exported.file]))
        }
        setDone({ label: `拆成 ${plans.length} 个独立订单，各 1 份 Excel`, paths })
        toastSuccess(`已拆分保存并导出 ${plans.length} 个订单`)
      }
    } finally {
      setSaving(false)
    }
  }

  const qtyChanged = (tab: TowerTab | undefined): boolean =>
    Boolean(
      tab?.rowsLoadedFor &&
      Number(tab.qty.trim() || '0') !== tab.rowsLoadedFor.qty &&
      tab.rowsLoadedFor.model === tab.model
    )

  const removeTab = async (index: number): Promise<void> => {
    const tab = tabs[index]
    if (!tab) return
    if (tabs.length <= 1) {
      toastError('至少要保留一个塔型；如果整单识别错了，请关闭窗口重新识别', MULTI_TOWER_TARGET)
      return
    }
    if (savedAny) {
      toastError('这张单已经保存过订单，不能再删塔型；请关闭窗口重新建单', MULTI_TOWER_TARGET)
      return
    }
    const edited = tab.rows.length > 0 && hasEdits(tab)
    const text = edited
      ? `「${tab.model}」已经改过材料，删除后这些改动会丢失。确定删除这个塔型吗？`
      : `确定删除「${tab.model}」这个塔型吗？删除后它不会出现在本单。`
    if (!(await askConfirm({ title: '删除塔型', description: text, confirmLabel: '删除' }))) return
    setTabs((prev) => prev.filter((_, item) => item !== index))
    setActive((prev) => (index < prev ? prev - 1 : Math.max(0, Math.min(prev, tabs.length - 2))))
  }

  return (
    <Modal
      open
      title="确认新订单 · 多个塔型"
      width={960}
      onClose={onClose}
      footer={
        done ? (
          <button type="button" className="btn-primary" onClick={onClose}>
            关闭
          </button>
        ) : (
          <>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={saving || tabs.length === 0 || tabs.some((tab) => tab.busy)}
              onClick={() => void saveAndExport()}
            >
              {saving
                ? '正在保存…'
                : mode === 'merge'
                  ? `合并保存并导出（1 个订单 / ${tabs.length} 份 Excel）`
                  : `拆分保存并导出（${tabs.length} 个订单）`}
            </button>
          </>
        )
      }
    >
      {done ? (
        <div className="space-y-3">
          <div className="rounded border border-[#cfe3d0] bg-[#f4faf5] px-3 py-2 text-[13px] text-[#2f6b3a]">
            ✓ {done.label}，文件已放在同一个采购文件夹里：
          </div>
          <ul className="space-y-1 rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
            {done.paths.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="space-y-3" data-issue-anchor="multi-tower">
          <div className="rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
            识别到 <b>{tabs.length}</b> 个塔型：{tabs.map((tab) => `${tab.model} · ${tab.qty || '?'} 台`).join('；')}
            。每台塔的材料可以分别改；保存时选「合并」是一个单号、每台塔各一份 Excel，选「拆分」是每个塔型各自一个订单。
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">单位名称</label>
              <input className="input" value={customer} onChange={(event) => setCustomer(event.target.value)} />
            </div>
            <div>
              <label className="label">关联项目</label>
              <select className="input" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                <option value="">不关联项目（临时清单）</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} · {project.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">保存方式</label>
              <div className="flex h-8 items-center gap-3 text-[12px] text-slate-600">
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    checked={mode === 'merge'}
                    disabled={savedAny}
                    onChange={() => setMode('merge')}
                  />
                  合并为一张订单
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    checked={mode === 'split'}
                    disabled={savedAny}
                    onChange={() => setMode('split')}
                  />
                  按塔型拆成多张
                </label>
                {savedAny ? <span className="text-[11px] text-slate-400">已保存过订单，保存方式已锁定</span> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
            {tabs.map((tab, index) => (
              <div
                key={tab.model}
                className={`flex items-center rounded border ${
                  index === active ? 'border-brand bg-[#f4f7ff] text-brand' : 'border-line text-slate-500'
                }`}
              >
                <button type="button" className="px-2.5 py-1 text-[12px]" onClick={() => setActive(index)}>
                  {tab.model} · {tab.qty || '?'} 台
                  <span className="ml-1 text-[11px] text-slate-400">{tab.rows.length} 行</span>
                </button>
                <button
                  type="button"
                  className="px-1.5 py-1 text-[13px] leading-none text-slate-400 hover:text-[#a8392c] disabled:cursor-not-allowed disabled:opacity-40"
                  title={savedAny ? '已保存订单，不能再删塔型' : '删除这个识别出来的塔型'}
                  aria-label={`删除塔型 ${tab.model}`}
                  disabled={savedAny || tabs.length <= 1}
                  onClick={() => void removeTab(index)}
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          {activeTab ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="label">当前塔型</label>
                  <input className="input" value={activeTab.model} disabled />
                </div>
                <div>
                  <label className="label">台数</label>
                  <input
                    className="input"
                    data-issue-anchor="multi-tower-qty"
                    inputMode="numeric"
                    value={activeTab.qty}
                    onChange={(event) => patchTab(activeTab.model, { qty: event.target.value })}
                  />
                </div>
                <div className="flex items-end">
                  <span className="pb-1 text-[11px] text-slate-400">
                    单台用料卡：{activeTab.cardModel || (activeTab.busy ? '读取中…' : '无卡')}
                  </span>
                </div>
              </div>

              {activeTab.note ? (
                <div
                  className={`rounded border px-3 py-2 text-[12px] ${
                    activeTab.note.tone === 'ok'
                      ? 'border-[#cfe3d0] bg-[#f4faf5] text-[#2f6b3a]'
                      : 'border-[#f0d9a8] bg-[#fffaf0] text-[#8a6d3b]'
                  }`}
                >
                  {activeTab.note.tone === 'ok' ? '✓ ' : '! '}
                  {activeTab.note.text}
                </div>
              ) : null}
              {qtyChanged(activeTab) ? (
                <div className="text-[11px] text-[#c0392b]">台数改过了，材料还在按老台数算</div>
              ) : null}

              <CustomerRequirementPanel
                currentModel={activeTab.model}
                currentQty={Number(activeTab.qty.trim() || '0')}
                rows={activeTab.rows}
                rowsForModel={(model) => {
                  const matched = tabs.find((tab) => sameTower(tab.model, model))
                  return matched?.rows ?? activeTab.rows
                }}
                orderModels={tabs.map((tab) => ({ model: tab.model, qty: Number(tab.qty) || 0 }))}
                onApply={applyRequirement}
              />

              {activeTab.requirementUndo ? (
                <div className="flex flex-wrap items-center gap-2 rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
                  <span className="min-w-0 flex-1">已按客户要求替换：{activeTab.requirementUndo.label}</span>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      if (!activeTab.requirementUndo) return
                      patchTab(activeTab.model, {
                        rows: activeTab.requirementUndo.rows,
                        requirementUndo: null
                      })
                    }}
                  >
                    撤销替换
                  </button>
                </div>
              ) : null}

              <div className="rounded border border-line">
                <div className="flex items-center justify-between border-b border-line bg-[#f7f8fa] px-3 py-1.5">
                  <span className="text-[12px] font-medium text-slate-700">
                    {activeTab.model} 本单材料（可逐行修改）
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {activeTab.busy ? '正在按单台用料算…' : `共 ${activeTab.rows.length} 行`}
                  </span>
                </div>
                <div className="max-h-[34vh] overflow-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="th w-[92px]">组件</th>
                        <th className="th w-[150px]">规格</th>
                        <th className="th">名称</th>
                        <th className="th w-[76px] text-center">数量</th>
                        <th className="th w-[82px] text-center">单位</th>
                        <th className="th w-[46px]"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeTab.rows.length === 0 ? (
                        <tr>
                          <td className="td text-center text-[12px] text-slate-400" colSpan={6}>
                            {activeTab.busy
                              ? '正在读取单台用料…'
                              : '还没有材料行，点下面「按单台用料重算」或「添加一行」'}
                          </td>
                        </tr>
                      ) : (
                        groupListFor(activeTab.groups, activeTab.rows)
                          .filter((group) => activeTab.rows.some((row) => row.category === group.key))
                          .map((group) => {
                            const groupRows = activeTab.rows.filter((row) => row.category === group.key)
                            return (
                              <Fragment key={group.key}>
                                {groupRows.map((row) => {
                                  const index = activeTab.rows.indexOf(row)
                                  return (
                                    <tr key={row.key}>
                                      <td className="p-1">
                                        <select
                                          className="input h-7 w-full px-1 text-[12px]"
                                          value={row.category}
                                          onChange={(event) => {
                                            const category = event.target.value
                                            updateRow(row.key, {
                                              category,
                                              unit: unitOfCategory(category) ?? row.unit
                                            })
                                          }}
                                        >
                                          {groupListFor(activeTab.groups, activeTab.rows).map((item) => (
                                            <option key={item.key} value={item.key}>
                                              {item.name}
                                            </option>
                                          ))}
                                        </select>
                                      </td>
                                      <td className="p-1">
                                        <input
                                          className="input h-7 w-full px-1 text-[12px]"
                                          value={row.spec}
                                          placeholder={`第 ${index + 1} 行规格`}
                                          onChange={(event) => updateRow(row.key, { spec: event.target.value })}
                                        />
                                      </td>
                                      <td className="p-1">
                                        <input
                                          className="input h-7 w-full px-1 text-[12px]"
                                          value={row.name}
                                          placeholder="可不填，默认跟组件同名"
                                          onChange={(event) => updateRow(row.key, { name: event.target.value })}
                                        />
                                      </td>
                                      <td className="p-1">
                                        <input
                                          className="input h-7 w-full px-1 text-center text-[12px]"
                                          inputMode="decimal"
                                          value={row.qty}
                                          onChange={(event) => updateRow(row.key, { qty: event.target.value })}
                                        />
                                      </td>
                                      <td className="p-1">
                                        <select
                                          className="input h-7 w-full px-1 text-[12px]"
                                          value={PURCHASE_UNITS.includes(row.unit) ? row.unit : ''}
                                          onChange={(event) => updateRow(row.key, { unit: event.target.value })}
                                        >
                                          {!PURCHASE_UNITS.includes(row.unit) ? (
                                            <option value="">{row.unit || '未填'}</option>
                                          ) : null}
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
                                          onClick={() => removeRow(row.key)}
                                        >
                                          删除
                                        </button>
                                      </td>
                                    </tr>
                                  )
                                })}
                                <tr key={`${group.key}-note`} className="bg-[#fbfcfd]">
                                  <td className="px-2 py-1.5" colSpan={6}>
                                    <div className="flex items-center gap-2">
                                      <span className="shrink-0 text-[11px] text-slate-500">
                                        组件备注 · {group.name}
                                      </span>
                                      <input
                                        className="input h-7 min-w-0 flex-1 px-2 text-[12px]"
                                        value={groupNotes[group.key] ?? ''}
                                        placeholder="本组件备注（可选），随订单保存"
                                        onChange={(event) =>
                                          setGroupNotes((prev) => ({ ...prev, [group.key]: event.target.value }))
                                        }
                                      />
                                    </div>
                                  </td>
                                </tr>
                              </Fragment>
                            )
                          })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
                  <button type="button" className="btn h-7 px-2 text-[12px]" disabled={activeTab.busy} onClick={addRow}>
                    ＋ 添加一行
                  </button>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    disabled={activeTab.busy}
                    onClick={() => {
                      void (async () => {
                        if (
                          hasEdits(activeTab) &&
                          !(await askConfirm({
                            title: '按单台用料重算',
                            description: '按单台用料重算会覆盖这台塔手改过的行，继续吗？'
                          }))
                        )
                          return
                        const qty = Number(activeTab.qty.trim() || '0')
                        if (!Number.isInteger(qty) || qty < 1) {
                          toastError('台数要填 1 以上的整数', MULTI_TOWER_QTY_TARGET)
                          return
                        }
                        void loadTab(activeTab.model, qty)
                      })()
                    }}
                  >
                    按单台用料重算
                  </button>
                  <span className="ml-auto text-[11px] text-slate-400">每台塔只改自己的清单，不回写单台用料卡</span>
                </div>
              </div>

              <div className="rounded border border-line px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] font-medium text-slate-700">CAD 图纸（当前塔型，可多选）</span>
                  <span className="text-[11px] text-slate-400">
                    {activeTab.cadLoading ? '正在读冷却塔项目卡片…' : `共 ${activeTab.cadCandidates.length} 个`}
                  </span>
                  <button type="button" className="btn ml-auto h-7 px-2 text-[12px]" onClick={() => void pickMoreCad()}>
                    手动选 CAD
                  </button>
                </div>
                {activeTab.cadCandidates.length === 0 && !activeTab.cadLoading ? (
                  <div className="mt-1 text-[11px] text-slate-400">没有自动带出 CAD，可点「手动选 CAD」补上。</div>
                ) : (
                  <div className="mt-1 flex max-h-[110px] flex-wrap gap-x-4 gap-y-1 overflow-auto">
                    {activeTab.cadCandidates.map((file) => (
                      <label
                        key={file.path}
                        className="flex max-w-[420px] items-center gap-1 text-[11px] text-slate-600"
                      >
                        <input
                          type="checkbox"
                          checked={activeTab.cadSelected.includes(file.path)}
                          onChange={(event) => toggleCad(file.path, event.target.checked)}
                        />
                        <span className="truncate" title={file.path}>
                          {file.name}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {activeTab.error ? (
                <div className="rounded border border-[#eccfca] bg-[#fdf4f3] px-3 py-2 text-[12px] text-[#a8392c]">
                  {activeTab.error}
                </div>
              ) : null}
            </>
          ) : null}

          {analysis.notes.length > 0 ? (
            <div className="rounded border border-line bg-[#fafbfc] px-3 py-2 text-[11px] text-slate-500">
              识别说明：{analysis.notes.join('；')}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  )
}
