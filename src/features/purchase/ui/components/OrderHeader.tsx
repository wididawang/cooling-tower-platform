import { EditableText, MetaField } from './EditableCells'
import { Link } from 'react-router-dom'
import { PURCHASE_STATUS_BADGE } from '@renderer/utils/format'
import { toastError } from '@renderer/store/toastStore'

import type { PurchasePageContext } from '../usePurchasePage'

export default function OrderHeader({ vm }: { vm: PurchasePageContext }) {
  const {
    activeTower, activeTowerDraftIssue, busy, conflictCount, detail, exportXlsx, projects, setConfirmDelete,
    setDetailTower, setStatus, setStockReturnOpen, staleDraftQty, startGenerateDraft, startGenerateTowerDraft,
    stockUsage, towerList, updateMeta,
  } = vm
  if (!detail) return null

  return (
            <div className="tech-panel shrink-0 px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="section-label">ORDER DOSSIER · 订单档案</span>
                <span className="text-[11px] text-tertiary">字段可直接点击修改</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {towerList.length > 1 ? (
                  <span className="page-title max-w-[420px] truncate" title={detail.order.model}>
                    {detail.order.model}
                  </span>
                ) : (
                  <EditableText
                    value={detail.order.model}
                    onCommit={(value) => void updateMeta({ model: value })}
                    className="w-[168px] page-title"
                  />
                )}
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[detail.order.status].className}`}
                >
                  {PURCHASE_STATUS_BADGE[detail.order.status].label}
                </span>
                <span className="text-[12px] text-slate-400">{detail.order.code}</span>
                {conflictCount > 0 ? (
                  <span className="text-[11px] text-[#b03a2e]">· 数量待核对 {conflictCount} 行</span>
                ) : null}
              </div>
              {towerList.length > 1 ? (
                <div className="mt-2 flex flex-wrap items-center gap-1 rounded border border-line bg-[#fafbfc] px-2 py-1.5">
                  <span className="mr-1 text-[11px] text-slate-400">塔型（共 {detail.order.towerQty} 台）</span>
                  {towerList.map((tower) => (
                    <button
                      key={tower.model}
                      type="button"
                      className={`rounded border px-2 py-0.5 text-[12px] transition-colors ${
                        activeTower?.model === tower.model
                          ? 'border-brand/60 bg-brand/10 text-brand'
                          : 'border-line text-secondary hover:border-brand/40'
                      }`}
                      onClick={() => setDetailTower(tower.model)}
                    >
                      {tower.model} · {tower.qty} 台
                      <span className="ml-1 text-[11px] text-slate-400">
                        {detail.items.filter((item) => item.towerModel === tower.model).length} 行
                      </span>
                      {tower.draftQty === undefined || tower.draftQty !== tower.qty ? (
                        <span className="ml-1 rounded bg-amber-50 px-1 text-[10px] text-amber-700">待重算</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 grid grid-cols-3 gap-x-5 gap-y-1 text-[12px] text-slate-500">
                <MetaField
                  label="单位名称"
                  value={detail.order.customer}
                  onCommit={(value) => void updateMeta({ customer: value })}
                />
                <MetaField
                  label={activeTower ? `${activeTower.model} 台数` : '数量'}
                  value={String(activeTower?.qty ?? detail.order.towerQty)}
                  suffix="台"
                  inputMode="numeric"
                  onCommit={(value) => {
                    const text = value.trim()
                    if (text === '') return
                    const next = Number(text)
                    if (!Number.isFinite(next) || !Number.isInteger(next)) {
                      toastError('台数只能填整数，比如 2')
                      return
                    }
                    if (next < 1) {
                      toastError('台数至少 1 台')
                      return
                    }
                    if (next > 1000) {
                      toastError('台数最多 1000 台')
                      return
                    }
                    if (activeTower) {
                      if (next === activeTower.qty) return
                      void updateMeta({
                        towers: towerList.map((tower) =>
                          tower.model === activeTower.model ? { ...tower, qty: next } : tower
                        )
                      })
                      return
                    }
                    if (next !== detail.order.towerQty) void updateMeta({ towerQty: next })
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
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                <span className="shrink-0">关联项目</span>
                <select
                  className="input h-7 w-[260px]"
                  value={detail.order.projectId ?? ''}
                  onChange={(event) => void updateMeta({ projectId: event.target.value || null })}
                >
                  <option value="">不关联项目（临时清单）</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.code} · {project.name}
                    </option>
                  ))}
                </select>
                {detail.order.projectId ? (
                  <Link to={`/projects/${detail.order.projectId}`} className="text-brand hover:underline">
                    打开项目 ↗
                  </Link>
                ) : null}
              </div>
              {activeTower ? (
                activeTowerDraftIssue ? (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] text-[#8a5a00]">
                    <span className="min-w-0 flex-1 leading-relaxed">
                      {activeTowerDraftIssue === 'empty'
                        ? `「${activeTower.model}」还没有材料行，先按单台用料生成 ${activeTower.qty} 台的清单。`
                        : activeTowerDraftIssue === 'missing'
                          ? `「${activeTower.model}」还没有按单台用料生成过材料，当前台数 ${activeTower.qty} 台。`
                          : `「${activeTower.model}」台数已改成 ${activeTower.qty} 台，材料还是按 ${activeTower.draftQty ?? 0} 台算的。`}
                      重算只替换这台塔的自动行，其他塔型不动，算错了还能撤销。
                    </span>
                    <button
                      type="button"
                      className="btn shrink-0"
                      disabled={busy}
                      onClick={() => void startGenerateTowerDraft()}
                    >
                      按 {activeTower.qty} 台重算
                    </button>
                  </div>
                ) : null
              ) : staleDraftQty !== null ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded border border-[#e6c07b] bg-[#fff8e6] px-2.5 py-2 text-[12px] text-[#8a5a00]">
                  <span className="min-w-0 flex-1 leading-relaxed">
                    台数已改成 {detail.order.towerQty} 台，明细还是按 {staleDraftQty} 台算的，数量没跟着变。
                    重算会替换自动生成的行、保留你手工加的行，算错了还能撤销。
                  </span>
                  <button
                    type="button"
                    className="btn shrink-0"
                    disabled={busy}
                    onClick={() => void startGenerateDraft()}
                  >
                    按 {detail.order.towerQty} 台重算
                  </button>
                </div>
              ) : null}
              {detail.order.sourceFiles.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
                  <span>来源文件：</span>
                  {detail.order.sourceFiles.map((file) => (
                    <button
                      key={file}
                      type="button"
                      title={file}
                      className="text-brand hover:underline"
                      onClick={() => void window.api.app.openPath(file)}
                    >
                      {file.split(/[\\/]/).pop()}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportXlsx()}>
                  {activeTower ? `导出 ${towerList.length} 份塔型 Excel` : '导出 Excel'}
                </button>
                {!activeTower ? (
                  <button type="button" className="btn" disabled={busy} onClick={() => void startGenerateDraft()}>
                    {busy ? '生成中…' : '按单台用料生成草稿'}
                  </button>
                ) : null}
                {stockUsage.length > 0 ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    title="把这张单用掉、还没退回的库存退回仓库"
                    onClick={() => setStockReturnOpen(true)}
                  >
                    退回库存（{stockUsage.length} 种）
                  </button>
                ) : null}
                {detail.order.status === 'confirmed' ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void setStatus(detail.order.id, 'draft')}
                    title="点错了就退回草稿，继续改"
                  >
                    退回草稿
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void setStatus(detail.order.id, 'confirmed')}
                  >
                    确认订单
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy || detail.order.status === 'history'}
                  onClick={() => void setStatus(detail.order.id, 'history')}
                >
                  存为历史
                </button>
                <button
                  type="button"
                  className="btn text-[#b1352a] hover:border-[#e2b3ad] hover:bg-[#fdf2f1] hover:text-[#9c2f26]"
                  onClick={() => setConfirmDelete(true)}
                >
                  删除
                </button>
              </div>
            </div>
  )
}
