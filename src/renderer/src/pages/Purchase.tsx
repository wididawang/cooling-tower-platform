import { useEffect, useMemo, useState } from 'react'
import type { AnalysisCandidate, ItemSource, PurchaseItem, PurchaseOrder, PurchaseStatus } from '../../../shared/types'
import EmptyState from '../components/EmptyState'
import Modal from '../components/Modal'
import { usePurchaseStore } from '../store/purchaseStore'

/** 与用户模板「冷却塔订单配置表」一致的 13 个组件顺序 */
const CATEGORY_ORDER = [
  '板件',
  '风机',
  '填料',
  '冷却器',
  '弯头',
  '喷淋水泵',
  '循环水泵',
  '水箱',
  '电控柜',
  '五金件',
  '电加热管',
  'PVC板',
  '进出管径'
]

const CATEGORY_ALIAS: Record<string, string> = { 冷却器管: '冷却器', 水泵: '循环水泵', 其他: '五金件' }

function normCategory(category: string): string {
  return CATEGORY_ALIAS[category] ?? category
}

const STATUS_LABEL: Record<PurchaseStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  history: '历史订单'
}

const STATUS_STYLE: Record<PurchaseStatus, string> = {
  draft: 'bg-[#eef4fb] text-brand',
  confirmed: 'bg-[#e8f5ec] text-[#1e7b43]',
  history: 'bg-slate-100 text-slate-500'
}

const SOURCE_LABEL: Record<ItemSource, string> = {
  template: '模板',
  history: '历史',
  library: '资料库',
  contract: '合同',
  ai: '智能分析',
  manual: '手工'
}

interface NewItemForm {
  category: string
  spec: string
  qty: string
  note: string
}

const EMPTY_FORM: NewItemForm = { category: '板件', spec: '', qty: '1', note: '' }

interface MetaForm {
  customer: string
  towerQty: string
  shipDate: string
  shipAddress: string
  contactPhone: string
  orderDate: string
  note: string
}

function metaOf(order: PurchaseOrder): MetaForm {
  return {
    customer: order.customer ?? '',
    towerQty: String(order.towerQty),
    shipDate: order.shipDate ?? '',
    shipAddress: order.shipAddress ?? '',
    contactPhone: order.contactPhone ?? '',
    orderDate: order.orderDate ?? '',
    note: order.note ?? ''
  }
}

export default function Purchase(): JSX.Element {
  const {
    orders,
    activeId,
    detail,
    materials,
    materialKeyword,
    loading,
    busy,
    select,
    createOrder,
    removeOrder,
    setStatus,
    updateMeta,
    generateDraft,
    exportXlsx,
    analyzeFiles,
    createFromAnalysis,
    updateQty,
    updateItem,
    addItem,
    removeItem,
    loadOrders,
    setMaterialKeyword
  } = usePurchaseStore()

  useEffect(() => {
    void loadOrders()
  }, [loadOrders])

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ model: '', customer: '', towerQty: '1' })
  const [itemOpen, setItemOpen] = useState(false)
  const [itemForm, setItemForm] = useState<NewItemForm>(EMPTY_FORM)
  const [metaOpen, setMetaOpen] = useState(false)
  const [metaForm, setMetaForm] = useState<MetaForm | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [materialOpen, setMaterialOpen] = useState(false)
  const [analysis, setAnalysis] = useState<AnalysisCandidate | null>(null)
  const [analysisForm, setAnalysisForm] = useState({ model: '', towerQty: '1', customer: '' })
  const [analysisBusy, setAnalysisBusy] = useState(false)

  const items = detail?.items ?? []
  const conflictCount = items.filter((item) => item.conflict).length
  const groups = useMemo(
    () =>
      CATEGORY_ORDER.map((category, index) => ({
        category,
        index: index + 1,
        items: items.filter((item) => normCategory(item.category) === category)
      })),
    [items]
  )
  const filteredMaterials = useMemo(() => {
    const kw = materialKeyword.trim().toLowerCase()
    if (!kw) return materials
    return materials.filter(
      (item) => item.category.includes(kw) || item.spec.toLowerCase().includes(kw) || item.name.toLowerCase().includes(kw)
    )
  }, [materials, materialKeyword])

  return (
    <div className="flex h-full min-h-0 gap-3">
      <aside className="flex w-[288px] shrink-0 flex-col gap-3">
        <div className="card flex shrink-0 items-center justify-between px-3 py-2">
          <span className="text-[13px] font-medium text-slate-800">采购订单（{orders.length}）</span>
          <button type="button" className="btn-primary h-7 px-2 text-[12px]" onClick={() => setCreateOpen(true)}>
            ＋ 新建订单
          </button>
        </div>

        <div className="card min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="py-10 text-center text-[12px] text-slate-400">正在读取订单…</div>
          ) : orders.length === 0 ? (
            <div className="px-2 py-10 text-center text-[12px] text-slate-400">
              还没有订单。
              <br />
              新建一个订单，或把历史配置表导入成历史订单。
            </div>
          ) : (
            <ul className="space-y-1.5">
              {orders.map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    data-order-id={order.id}
                    onClick={() => void select(order.id)}
                    className={`w-full rounded border px-2.5 py-2 text-left transition-colors ${
                      activeId === order.id ? 'border-brand bg-[#eef4fb]' : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-medium text-slate-800">{order.model}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[order.status]}`}>
                        {STATUS_LABEL[order.status]}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {order.customer || '未填单位'} · {order.towerQty} 台 · {order.itemCount} 项
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{order.code}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col gap-3">
        {!detail ? (
          <div className="card flex flex-1 items-center justify-center">
            <EmptyState
              title="左侧选一个订单"
              description="新建订单后，用资料库的标准用量生成采购草稿，再按合同核对数量。"
            />
          </div>
        ) : (
          <>
            <div className="card shrink-0 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <EditableText
                  value={detail.order.model}
                  onCommit={(value) => void updateMeta({ model: value })}
                  className="w-[168px] text-[15px] font-semibold text-slate-800"
                />
                <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[detail.order.status]}`}>
                  {STATUS_LABEL[detail.order.status]}
                </span>
                <span className="text-[12px] text-slate-400">{detail.order.code}</span>
                {conflictCount > 0 ? (
                  <span className="text-[11px] text-[#b03a2e]">· 数量待核对 {conflictCount} 行</span>
                ) : null}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-x-5 gap-y-1 text-[12px] text-slate-500">
                <MetaField
                  label="单位名称"
                  value={detail.order.customer}
                  onCommit={(value) => void updateMeta({ customer: value })}
                />
                <MetaField
                  label="数量"
                  value={String(detail.order.towerQty)}
                  suffix="台"
                  inputMode="numeric"
                  onCommit={(value) => {
                    const next = Number(value)
                    if (Number.isFinite(next) && next >= 0 && next !== detail.order.towerQty) {
                      void updateMeta({ towerQty: next })
                    }
                  }}
                />
                <MetaField
                  label="发货日期"
                  value={detail.order.shipDate}
                  placeholder="未填"
                  onCommit={(value) => void updateMeta({ shipDate: value })}
                />
                <MetaField
                  label="发货地址"
                  value={detail.order.shipAddress}
                  onCommit={(value) => void updateMeta({ shipAddress: value })}
                />
                <MetaField
                  label="联系电话"
                  value={detail.order.contactPhone}
                  onCommit={(value) => void updateMeta({ contactPhone: value })}
                />
                <MetaField
                  label="下单日期"
                  value={detail.order.orderDate}
                  onCommit={(value) => void updateMeta({ orderDate: value })}
                />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn"
                    disabled={analysisBusy}
                    onClick={() => {
                      void (async () => {
                        setAnalysisBusy(true)
                        const candidate = await analyzeFiles()
                        setAnalysisBusy(false)
                        if (!candidate) return
                        setAnalysis(candidate)
                        setAnalysisForm({
                          model: candidate.model ?? '',
                          towerQty: String(candidate.towerQty || 1),
                          customer: ''
                        })
                      })()
                    }}
                  >
                    {analysisBusy ? '识别中…' : '分析合同 / 技术方案'}
                  </button>
                  <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportXlsx()}>
                    导出 Excel
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setMetaForm(metaOf(detail.order))
                      setMetaOpen(true)
                    }}
                  >
                    编辑订单信息
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => void generateDraft()}>
                    {busy ? '生成中…' : '按资料库生成草稿'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || detail.order.status === 'confirmed'}
                    onClick={() => void setStatus(detail.order.id, 'confirmed')}
                  >
                    确认订单
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || detail.order.status === 'history'}
                    onClick={() => void setStatus(detail.order.id, 'history')}
                  >
                    存为历史
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmDelete(true)}>
                    删除
                  </button>
                </div>
            </div>

            <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
                <span className="text-[13px] font-medium text-slate-800">冷却塔订单配置表</span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">所有参数可直接改：点格子输入，回车或点空白保存</span>
                  <button
                    type="button"
                    className="btn h-7 px-2 text-[12px]"
                    onClick={() => {
                      setItemForm(EMPTY_FORM)
                      setItemOpen(true)
                    }}
                  >
                    ＋ 添加行
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="th w-[48px] text-center">序号</th>
                      <th className="th w-[92px]">组件名称</th>
                      <th className="th">型号规格</th>
                      <th className="th w-[96px] text-center">数量</th>
                      <th className="th">备注</th>
                      <th className="th w-[76px] text-center">来源</th>
                      <th className="th w-[52px] text-center">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((group) =>
                      group.items.length === 0 ? (
                        <tr key={group.category}>
                          <td className="td text-center text-slate-400">{group.index}</td>
                          <td className="td text-slate-600">{group.category}</td>
                          <td className="td text-slate-400" colSpan={2}>
                            未填
                          </td>
                          <td className="td text-slate-400">—</td>
                          <td className="td" />
                          <td className="td text-center">
                            <button
                              type="button"
                              className="text-[11px] text-brand hover:underline"
                              onClick={() => {
                                setItemForm({ ...EMPTY_FORM, category: group.category })
                                setItemOpen(true)
                              }}
                            >
                              添加
                            </button>
                          </td>
                        </tr>
                      ) : (
                        group.items.map((item, idx) => (
                          <tr key={item.id} className={item.conflict ? 'bg-[#fff7f6]' : undefined}>
                            {idx === 0 ? (
                              <>
                                <td className="td text-center text-slate-500" rowSpan={group.items.length}>
                                  {group.index}
                                </td>
                                <td className="td text-slate-700" rowSpan={group.items.length}>
                                  {group.category}
                                </td>
                              </>
                            ) : null}
                            <td className="td">
                              <EditableText
                                value={item.spec || item.name}
                                placeholder="未填"
                                onCommit={(value) =>
                                  void updateItem(item.id, item.spec ? { spec: value } : { name: value })
                                }
                              />
                            </td>
                            <td className="td text-center">
                              <QtyInput item={item} onCommit={(qty) => void updateQty(item.id, qty)} />
                            </td>
                            <td className="td">
                              {item.conflict ? (
                                <div className="mb-0.5 text-[11px] text-[#c0392b]">{item.conflict}</div>
                              ) : null}
                              <EditableText
                                value={item.note ?? ''}
                                placeholder="—"
                                className="text-[11px]"
                                onCommit={(value) => void updateItem(item.id, { note: value })}
                              />
                            </td>
                            <td className="td text-center">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                                {SOURCE_LABEL[item.sourceKind]}
                              </span>
                            </td>
                            <td className="td text-center">
                              <button
                                type="button"
                                className="text-[11px] text-slate-400 hover:text-[#c0392b]"
                                onClick={() => void removeItem(item.id)}
                              >
                                删除
                              </button>
                            </td>
                          </tr>
                        ))
                      )
                    )}
                    <tr className="bg-[#fafbfc]">
                      <td className="td" colSpan={2}>
                        合计
                      </td>
                      <td className="td text-slate-500">
                        13 组 · {items.length} 行 · 共 {items.reduce((sum, item) => sum + item.qty, 0)} 件
                      </td>
                      <td className="td" colSpan={4} />
                    </tr>
                    <tr>
                      <td className="td text-center text-slate-500">备注</td>
                      <td className="td text-slate-700" colSpan={6}>
                        <EditableText
                          value={detail.order.note ?? ''}
                          placeholder="未填，点这里写订单备注"
                          onCommit={(value) => void updateMeta({ note: value })}
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card shrink-0 overflow-hidden">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-left"
                onClick={() => setMaterialOpen((prev) => !prev)}
              >
                <span className="text-[13px] font-medium text-slate-800">
                  物料库 · {detail.order.model}（{materials.length} 项）
                </span>
                <span className="text-[11px] text-slate-400">{materialOpen ? '收起' : '展开'}</span>
              </button>
              {materialOpen ? (
                <div className="max-h-[200px] overflow-auto border-t border-line">
                  <div className="sticky top-0 z-10 border-b border-line bg-white px-3 py-2">
                    <input
                      className="input h-7"
                      placeholder="搜规格或名称，如 915*1648 / 11# / 弯头"
                      value={materialKeyword}
                      onChange={(event) => setMaterialKeyword(event.target.value)}
                    />
                  </div>
                  {filteredMaterials.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      资料库里还没有这个型号的物料，后续可在物料库补录。
                    </div>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className="th w-[92px]">组件</th>
                          <th className="th w-[170px]">规格</th>
                          <th className="th">名称</th>
                          <th className="th w-[96px] text-center">单台用量</th>
                          <th className="th w-[110px]">来源</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredMaterials.map((material) => (
                          <tr key={material.id}>
                            <td className="td">{normCategory(material.category)}</td>
                            <td className="td">{material.spec}</td>
                            <td className="td">{material.name}</td>
                            <td className="td text-center">{material.qtyPerTower ?? '—'}</td>
                            <td className="td text-slate-400">{material.source || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : null}
            </div>
          </>
        )}
      </section>

      <Modal
        open={analysis !== null}
        title="合同 / 技术方案识别结果"
        width={620}
        onClose={() => setAnalysis(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setAnalysis(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!analysisForm.model.trim()}
              onClick={() => {
                if (!analysis) return
                void createFromAnalysis(
                  {
                    ...analysis,
                    model: analysisForm.model.trim().toUpperCase(),
                    towerQty: Number(analysisForm.towerQty) || 1
                  },
                  analysisForm.customer
                )
                setAnalysis(null)
              }}
            >
              用这个新建订单并生成草稿
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">型号</label>
              <input
                className="input"
                value={analysisForm.model}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, model: event.target.value }))}
              />
            </div>
            <div>
              <label className="label">台数</label>
              <input
                className="input"
                inputMode="numeric"
                value={analysisForm.towerQty}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, towerQty: event.target.value }))}
              />
            </div>
            <div>
              <label className="label">单位名称</label>
              <input
                className="input"
                value={analysisForm.customer}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
              />
            </div>
          </div>

          {analysis && analysis.notes.length > 0 ? (
            <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              {analysis.notes.map((note) => (
                <div key={note}>· {note}</div>
              ))}
            </div>
          ) : null}

          <div className="space-y-2">
            {analysis?.files.map((file) => (
              <div key={file.path} className="rounded border border-line px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="truncate text-[12px] font-medium text-slate-700">{file.name}</span>
                  <span className="ml-2 shrink-0 text-[11px] text-slate-400">
                    {file.ext.replace('.', '').toUpperCase()} · {file.charCount} 字
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  型号：{file.model ?? '未识别'} · 台数：{file.towerQty ?? '未识别'}
                  {file.circulation ? ` · 循环水量：${file.circulation}` : ''}
                </div>
                {file.snippets.length > 0 ? (
                  <div className="mt-1 space-y-0.5 text-[11px] text-slate-400">
                    {file.snippets.map((snippet) => (
                      <div key={snippet} className="truncate">
                        「{snippet}」
                      </div>
                    ))}
                  </div>
                ) : null}
                {file.warnings.length > 0 && !file.model && !file.towerQty ? (
                  <div className="mt-1 text-[11px] text-[#c0392b]">{file.warnings.join('；')}</div>
                ) : null}
              </div>
            ))}
          </div>

          <p className="text-[11px] leading-5 text-slate-400">
            识别是本地规则（不联网、不调用外部模型）：能读 xlsx / docx / pdf 的文字，抓型号和台数。扫描件、
            老 .doc 或写法特殊时读不全，可把文件发我解析后再导入。
          </p>
        </div>
      </Modal>

      <Modal
        open={createOpen}
        title="新建采购订单"
        width={460}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!form.model.trim()}
              onClick={() => {
                void createOrder({
                  model: form.model.trim().toUpperCase(),
                  customer: form.customer.trim() || undefined,
                  towerQty: Number(form.towerQty) || 1
                })
                setCreateOpen(false)
                setForm({ model: '', customer: '', towerQty: '1' })
              }}
            >
              创建
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="label">塔型型号（如 KBL-400T / 400K）</label>
            <input
              className="input"
              autoFocus
              placeholder="KBL-400T"
              value={form.model}
              onChange={(event) => setForm((prev) => ({ ...prev, model: event.target.value }))}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              型号决定用资料库里哪一组标准用量；和「冷却塔项目文件」里的卡片同名时可直接对应。
            </p>
          </div>
          <div>
            <label className="label">单位名称</label>
            <input
              className="input"
              placeholder="聚利泰合国际贸易有限公司"
              value={form.customer}
              onChange={(event) => setForm((prev) => ({ ...prev, customer: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">数量（台）</label>
            <input
              className="input w-[120px]"
              inputMode="numeric"
              value={form.towerQty}
              onChange={(event) => setForm((prev) => ({ ...prev, towerQty: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={metaOpen}
        title="订单信息"
        width={520}
        onClose={() => setMetaOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setMetaOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                if (metaForm) {
                  void updateMeta({
                    customer: metaForm.customer.trim() || null,
                    towerQty: Number(metaForm.towerQty) || 1,
                    shipDate: metaForm.shipDate.trim() || null,
                    shipAddress: metaForm.shipAddress.trim() || null,
                    contactPhone: metaForm.contactPhone.trim() || null,
                    orderDate: metaForm.orderDate.trim() || null,
                    note: metaForm.note.trim() || null
                  })
                }
                setMetaOpen(false)
              }}
            >
              保存
            </button>
          </>
        }
      >
        {metaForm ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">单位名称</label>
              <input
                className="input"
                value={metaForm.customer}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, customer: event.target.value } : prev))}
              />
            </div>
            <div>
              <label className="label">数量（台）</label>
              <input
                className="input"
                inputMode="numeric"
                value={metaForm.towerQty}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, towerQty: event.target.value } : prev))}
              />
            </div>
            <div>
              <label className="label">发货日期</label>
              <input
                className="input"
                placeholder="2026-12-20"
                value={metaForm.shipDate}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, shipDate: event.target.value } : prev))}
              />
            </div>
            <div>
              <label className="label">下单日期</label>
              <input
                className="input"
                placeholder="2026-12-05"
                value={metaForm.orderDate}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, orderDate: event.target.value } : prev))}
              />
            </div>
            <div className="col-span-2">
              <label className="label">发货地址</label>
              <input
                className="input"
                value={metaForm.shipAddress}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, shipAddress: event.target.value } : prev))}
              />
            </div>
            <div>
              <label className="label">联系电话</label>
              <input
                className="input"
                value={metaForm.contactPhone}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, contactPhone: event.target.value } : prev))}
              />
            </div>
            <div className="col-span-2">
              <label className="label">备注（对应模板最后一行备注）</label>
              <textarea
                className="input h-20 py-1.5"
                value={metaForm.note}
                onChange={(event) => setMetaForm((prev) => (prev ? { ...prev, note: event.target.value } : prev))}
              />
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={itemOpen}
        title="添加明细行"
        width={460}
        onClose={() => setItemOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setItemOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!itemForm.spec.trim()}
              onClick={() => {
                const spec = itemForm.spec.trim()
                void addItem({
                  category: itemForm.category,
                  name: `${itemForm.category} ${spec}`,
                  spec,
                  unit: '件',
                  qty: Number(itemForm.qty) || 0,
                  sourceKind: 'manual',
                  note: itemForm.note.trim() || undefined
                })
                setItemOpen(false)
              }}
            >
              添加
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">组件名称</label>
            <select
              className="input"
              value={itemForm.category}
              onChange={(event) => setItemForm((prev) => ({ ...prev, category: event.target.value }))}
            >
              {CATEGORY_ORDER.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">型号规格</label>
            <input
              className="input"
              placeholder="3000*1250*1.8"
              value={itemForm.spec}
              onChange={(event) => setItemForm((prev) => ({ ...prev, spec: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">数量</label>
            <input
              className="input"
              inputMode="numeric"
              value={itemForm.qty}
              onChange={(event) => setItemForm((prev) => ({ ...prev, qty: event.target.value }))}
            />
          </div>
          <div>
            <label className="label">备注</label>
            <input
              className="input"
              value={itemForm.note}
              onChange={(event) => setItemForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={confirmDelete}
        title="删除订单"
        width={400}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                if (detail) void removeOrder(detail.order.id)
                setConfirmDelete(false)
              }}
            >
              删除
            </button>
          </>
        }
      >
        <p className="text-[13px] text-slate-600">
          订单 {detail?.order.code} 和它的 {items.length} 行明细都会从本机数据库删除，不会删硬盘上的合同和方案文件。
        </p>
      </Modal>
    </div>
  )
}

/** 通用输入格：失焦或回车提交，值为空时按空串处理 */
function EditableText({
  value,
  onCommit,
  placeholder = '未填',
  className = '',
  inputMode
}: {
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  className?: string
  inputMode?: 'text' | 'numeric'
}): JSX.Element {
  const [text, setText] = useState(value ?? '')
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing) setText(value ?? '')
  }, [value, editing])

  return (
    <input
      className={`w-full min-w-0 border-b border-dashed border-slate-200 bg-transparent px-1 py-0.5 text-slate-700 outline-none transition-colors hover:border-slate-300 hover:bg-white focus:border-solid focus:border-brand focus:bg-white ${className}`}
      value={editing ? text : value ?? ''}
      placeholder={placeholder}
      inputMode={inputMode}
      onFocus={() => {
        setEditing(true)
        setText(value ?? '')
      }}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        setEditing(false)
        const next = text.trim()
        if (next !== (value ?? '').trim()) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

/** 抬头字段：标签 + 可编辑值 + 可选单位 */
function MetaField({
  label,
  value,
  onCommit,
  placeholder = '未填',
  suffix,
  inputMode
}: {
  label: string
  value: string | null
  onCommit: (value: string) => void
  placeholder?: string
  suffix?: string
  inputMode?: 'text' | 'numeric'
}): JSX.Element {
  return (
    <label className="flex min-w-0 items-center gap-0.5">
      <span className="shrink-0">{label}：</span>
      <EditableText
        value={value}
        onCommit={onCommit}
        placeholder={placeholder}
        inputMode={inputMode}
        className="min-w-0 flex-1"
      />
      {suffix ? <span className="shrink-0">{suffix}</span> : null}
    </label>
  )
}

/** 数量输入：失焦或回车提交，避免每敲一下就写库 */
function QtyInput({ item, onCommit }: { item: PurchaseItem; onCommit: (qty: number) => void }): JSX.Element {
  const [value, setValue] = useState(String(item.qty))
  const [editing, setEditing] = useState(false)
  const shown = editing ? value : String(item.qty)

  return (
    <input
      className="input h-7 w-[76px] text-center"
      inputMode="numeric"
      value={shown}
      onFocus={() => {
        setEditing(true)
        setValue(String(item.qty))
      }}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        setEditing(false)
        const next = Number(value)
        if (Number.isFinite(next) && next >= 0 && next !== item.qty) onCommit(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}
