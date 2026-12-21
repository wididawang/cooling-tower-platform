import { useEffect, useMemo, useState } from 'react'
import { ClipboardCheck, FileCode2, Plus, RefreshCw, Scissors } from 'lucide-react'
import { Badge, Button, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import ReferenceProductionBoard from '@features/production/ui/ReferenceProductionBoard'
import { SectionCard, optionalText, parseOptionalNumber } from '@features/business/ui/BusinessUi'
import { unwrap, useApiData } from '@features/business/ui/useApiData'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type {
  CuttingBatch,
  CuttingBatchItem,
  CuttingFileCheckResult,
  PartRevision
} from '@features/production/types'
import {
  BATCH_STATUS_LABEL,
  ProductionFlow,
  Field,
  NoProject,
  ProjectPicker,
  formatDateTime,
  formatQty,
  useProductionProject
} from '@features/production/ui/ProductionShared'

const inp = 'h-9 w-full rounded-ctl border border-line bg-surface px-2.5 text-[13px] text-slate-900 outline-none focus:border-accent'

function emptyResult<T>(data: T): Promise<import('@shared/result').Result<T>> {
  return Promise.resolve({ ok: true, data })
}

function CutResultRow({
  item,
  batchStatus,
  onSaved
}: {
  item: CuttingBatchItem
  batchStatus: string
  onSaved: () => void
}): JSX.Element {
  const [completed, setCompleted] = useState(String(item.completedQty))
  const [scrapped, setScrapped] = useState(String(item.scrappedQty))
  const [reworked, setReworked] = useState(String(item.reworkedQty))
  const [reason, setReason] = useState(item.note ?? '')
  const [busy, setBusy] = useState(false)
  const editable = batchStatus === 'planned' || batchStatus === 'in_progress'
  const remaining = Math.max(0, item.plannedQty - item.completedQty - item.scrappedQty)

  useEffect(() => {
    setCompleted(String(item.completedQty))
    setScrapped(String(item.scrappedQty))
    setReworked(String(item.reworkedQty))
    setReason(item.note ?? '')
  }, [item])

  return (
    <tr className="border-t border-line/60 align-middle">
      <td className="py-2">
        <div className="font-medium text-slate-800">{item.partCode}</div>
        <div className="text-[11px] text-slate-500">{item.partName}{item.towerModel ? ` · ${item.towerModel}` : ''}</div>
        <div className="text-[11px] text-slate-400">{item.drawingNo ?? '无图号'} · {item.material ?? '未填材质'}</div>
      </td>
      <td>{formatQty(item.plannedQty)} {item.unit}</td>
      {editable ? (
        <>
          <td>
            <input aria-label={`${item.partCode} 已切`} className={`${inp} w-20`} inputMode="decimal" value={completed} onChange={(e) => setCompleted(e.target.value)} />
          </td>
          <td>
            <input aria-label={`${item.partCode} 返工`} className={`${inp} w-20`} inputMode="decimal" value={reworked} onChange={(e) => setReworked(e.target.value)} />
          </td>
          <td>
            <input aria-label={`${item.partCode} 报废`} className={`${inp} w-20`} inputMode="decimal" value={scrapped} onChange={(e) => setScrapped(e.target.value)} />
          </td>
          <td>
            <input aria-label={`${item.partCode} 原因备注`} className={inp} placeholder="返工/报废原因" value={reason} onChange={(e) => setReason(e.target.value)} />
          </td>
          <td className="text-slate-500">{formatQty(remaining)}</td>
          <td className="text-right">
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const c = parseOptionalNumber(completed) ?? 0
                  const s = parseOptionalNumber(scrapped) ?? 0
                  const r = parseOptionalNumber(reworked) ?? 0
                  await unwrap(
                    window.api.business.production.recordCuttingResult({
                      batchId: item.batchId,
                      partItemId: item.partItemId,
                      completedQty: c,
                      scrappedQty: s,
                      reworkedQty: r,
                      reason: optionalText(reason),
                      operator: '本机操作人'
                    })
                  )
                  toastSuccess(`${item.partCode} 切割结果已记录`)
                  onSaved()
                } catch (error) {
                  toastError(error instanceof Error ? error.message : '保存失败')
                } finally {
                  setBusy(false)
                }
              }}
            >
              保存结果
            </Button>
          </td>
        </>
      ) : (
        <>
          <td>{formatQty(item.completedQty)}</td>
          <td>{formatQty(item.reworkedQty)}</td>
          <td>{formatQty(item.scrappedQty)}</td>
          <td className="max-w-[180px] truncate" title={item.note ?? ''}>{item.note ?? '—'}</td>
          <td>—</td>
          <td />
        </>
      )}
    </tr>
  )
}

function BatchDetail({ batch, onChanged }: { batch: CuttingBatch; onChanged: () => void }): JSX.Element {
  const detailState = useApiData<CuttingBatch | null>(
    () => window.api.business.production.batchDetail(batch.id),
    null,
    [batch.id]
  )
  const detail = detailState.data
  const [filePath, setFilePath] = useState('')
  const [fileType, setFileType] = useState('NC')
  const [fileVersion, setFileVersion] = useState('')
  const [checks, setChecks] = useState<CuttingFileCheckResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const editable = batch.status === 'planned' || batch.status === 'in_progress'

  const refresh = (): void => {
    detailState.reload()
    onChanged()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-600">
        <span>批次号：<b className="text-slate-900">{batch.batchNo}</b></span>
        <span>板件版本：{detail?.revisionNo ?? batch.revisionNo ?? '—'}</span>
        <span>计划日期：{batch.plannedDate ?? '—'}</span>
        <span>责任人：{batch.owner ?? '—'}</span>
        <span>设备/工位：{[batch.equipment, batch.workstation].filter(Boolean).join(' / ') || '—'}</span>
        {batch.materialLot ? <span>材料批次：{batch.materialLot}</span> : null}
        <Badge tone={batch.status === 'completed' ? 'ok' : batch.status === 'cancelled' ? 'danger' : 'cyan'}>{BATCH_STATUS_LABEL[batch.status]}</Badge>
      </div>
      {batch.note ? <div className="text-[12px] text-slate-500">备注：{batch.note}</div> : null}

      {detailState.loading && !detail ? (
        <Skeleton className="h-24 w-full" />
      ) : detailState.error ? (
        <EmptyState title="批次明细读取失败" description={detailState.error} action={<Button variant="secondary" onClick={detailState.reload}>重试</Button>} />
      ) : detail ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] text-left text-[12px]">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-1">板件</th><th>计划数量</th><th>已切数量</th><th>返工</th><th>报废</th><th>原因/备注</th><th>未切余量</th><th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {(detail.items ?? []).map((item) => (
                  <CutResultRow key={`${item.id}-${item.updatedAt}`} item={item} batchStatus={batch.status} onSaved={refresh} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] text-slate-400">
            约束：已切+报废不能超过计划数量；返工数量不能超过已切+报废；状态由明细自动回写为切割中 / 已完工。
          </div>

          <div className="rounded-ctl border border-line bg-raised/40 p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-slate-800"><FileCode2 size={15} /> NC / 切割文件登记</div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || !editable}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      const picked = await unwrap(window.api.business.production.pickExternalFile('nc'))
                      if (picked) setFilePath(picked)
                    } catch (error) {
                      toastError(error instanceof Error ? error.message : '选择文件失败')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  选择文件
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || !filePath.trim()}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await unwrap(
                        window.api.business.production.registerCuttingFile({
                          batchId: batch.id,
                          filePath: filePath.trim(),
                          fileType: optionalText(fileType),
                          fileVersion: optionalText(fileVersion)
                        })
                      )
                      setFilePath('')
                      setFileVersion('')
                      toastSuccess('切割文件已登记并计算 SHA-256')
                      refresh()
                    } catch (error) {
                      toastError(error instanceof Error ? error.message : '登记失败')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  登记路径与哈希
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy || (detail.files ?? []).length === 0}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      const result = await unwrap(window.api.business.production.checkCuttingFiles(batch.id))
                      setChecks(result)
                      const bad = result.filter((item) => item.status !== 'ok').length
                      if (bad === 0) toastSuccess('全部切割文件与登记哈希一致')
                      else toastError(`${bad} 个切割文件被改动或丢失，已标记异常`)
                      refresh()
                    } catch (error) {
                      toastError(error instanceof Error ? error.message : '校验失败')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  <ClipboardCheck size={14} /> 校验文件一致性
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_110px_120px_auto]">
              <input className={inp} placeholder="NC 文件绝对路径（只登记路径与哈希，不生成/解析程序）" value={filePath} onChange={(e) => setFilePath(e.target.value)} />
              <input className={`${inp}`} placeholder="类型" value={fileType} onChange={(e) => setFileType(e.target.value)} />
              <input className={`${inp}`} placeholder="版本" value={fileVersion} onChange={(e) => setFileVersion(e.target.value)} />
              <span className="self-center text-[11px] text-slate-400">不复制、不改写原文件</span>
            </div>
            {(detail.files ?? []).length === 0 ? (
              <div className="mt-2 text-[12px] text-slate-400">还没有登记切割文件</div>
            ) : (
              <div className="mt-2 space-y-1.5">
                {(detail.files ?? []).map((file) => {
                  const check = checks?.find((item) => item.fileId === file.id)
                  return (
                    <div key={file.id} className="flex flex-wrap items-center gap-2 rounded border border-line bg-surface px-2 py-1.5 text-[12px]">
                      <Badge tone={file.changedFlag ? 'danger' : 'ok'}>{file.changedFlag ? '哈希异常' : '已登记'}</Badge>
                      <span className="font-medium text-slate-800">{[file.fileType, file.fileVersion].filter(Boolean).join(' / ') || '文件'}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-600" title={file.filePath}>{file.filePath}</span>
                      <span className="text-slate-400">{(file.fileSize / 1024).toFixed(1)} KB</span>
                      <span className="font-mono text-[11px] text-slate-500" title={file.fileHash}>{file.fileHash.slice(0, 12)}…</span>
                      {check ? (
                        <Badge tone={check.status === 'ok' ? 'ok' : 'danger'}>
                          {check.status === 'ok' ? '当前一致' : check.status === 'missing' ? '文件已丢失' : '文件已被改动'}
                        </Badge>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}

export default function CuttingPage(): JSX.Element {
  const { projects, projectId, setProjectId, loading: projectLoading } = useProductionProject()
  const revisionsState = useApiData<PartRevision[]>(
    () => (projectId ? window.api.business.production.revisions(projectId) : emptyResult([])),
    [],
    [projectId]
  )
  const batchesState = useApiData<CuttingBatch[]>(
    () => (projectId ? window.api.business.production.batches(projectId) : emptyResult([])),
    [],
    [projectId]
  )
  const confirmed = useMemo(() => revisionsState.data.filter((rev) => rev.status === 'confirmed'), [revisionsState.data])
  const [form, setForm] = useState({
    revisionId: '',
    plannedDate: new Date().toISOString().slice(0, 10),
    owner: '',
    equipment: '',
    workstation: '',
    materialLot: '',
    note: ''
  })
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)

  useEffect(() => {
    if (!form.revisionId && confirmed.length > 0) setForm((prev) => ({ ...prev, revisionId: confirmed[0].id }))
  }, [confirmed, form.revisionId])

  useEffect(() => {
    if (!selectedId && batchesState.data.length > 0) setSelectedId(batchesState.data[0].id)
  }, [batchesState.data, selectedId])

  const selectedBatch = batchesState.data.find((item) => item.id === selectedId) ?? batchesState.data[0] ?? null

  const refresh = (): void => {
    batchesState.reload()
    revisionsState.reload()
  }

  async function run(action: () => Promise<void>, okMessage?: string): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await action()
      if (okMessage) toastSuccess(okMessage)
    } catch (error) {
      toastError(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="CUTTING BATCHES"
        title="切割批次"
        description="按项目+计划日期生成批次（CUT-YYYYMMDD-序号），只能从已确认的板件版本生成；记录已切/返工/报废数量与切割文件哈希，不允许超计划数量，返工报废原因留痕。"
        actions={<ProjectPicker projects={projects} projectId={projectId} onChange={(id) => { setSelectedId(''); setProjectId(id) }} />}
      
    >

      <ReferenceProductionBoard active="cut" />

      <ProductionFlow active="cutting" />

      {!projectLoading && projects.length === 0 ? (
        <NoProject />
      ) : (
        <>
          <SectionCard
            title="批次列表"
            description="同一项目多次切割记成批次历史；点击批次查看明细、记录切割结果和登记 NC 文件。"
            actions={
              <Button variant="secondary" size="sm" onClick={() => setShowCreate((v) => !v)}>
                <Plus size={14} /> 新建切割批次
              </Button>
            }
          >
            {showCreate && (
              <div className="mb-3 rounded-ctl border border-line bg-raised/50 p-3">
                {confirmed.length === 0 ? (
                  <div className="text-[12px] text-warn">当前项目还没有「已确认」的板件版本。请先到「板件清单」新建版本并确认锁定，再回来生成切割批次。</div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
                      <Field label="板件版本（已确认）*" className="xl:col-span-2">
                        <select className={inp} value={form.revisionId} onChange={(e) => setForm({ ...form, revisionId: e.target.value })}>
                          {confirmed.map((rev) => <option key={rev.id} value={rev.id}>{rev.revisionNo}（{rev.itemCount} 项）</option>)}
                        </select>
                      </Field>
                      <Field label="计划日期 *">
                        <input type="date" className={inp} value={form.plannedDate} onChange={(e) => setForm({ ...form, plannedDate: e.target.value })} />
                      </Field>
                      <Field label="责任人">
                        <input className={inp} placeholder="可自由填写" value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} />
                      </Field>
                      <Field label="设备">
                        <input className={inp} placeholder="可选" value={form.equipment} onChange={(e) => setForm({ ...form, equipment: e.target.value })} />
                      </Field>
                      <Field label="工位">
                        <input className={inp} placeholder="可选" value={form.workstation} onChange={(e) => setForm({ ...form, workstation: e.target.value })} />
                      </Field>
                      <Field label="材料批次">
                        <input className={inp} value={form.materialLot} onChange={(e) => setForm({ ...form, materialLot: e.target.value })} />
                      </Field>
                      <Field label="备注" className="col-span-2 md:col-span-3 xl:col-span-5">
                        <input className={inp} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                      </Field>
                    </div>
                    <div className="mt-2 flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setShowCreate(false)}>取消</Button>
                      <Button
                        size="sm"
                        disabled={busy || !form.revisionId || !form.plannedDate}
                        onClick={() =>
                          void run(async () => {
                            const created = await unwrap(
                              window.api.business.production.createBatch({
                                projectId,
                                revisionId: form.revisionId,
                                plannedDate: form.plannedDate,
                                owner: optionalText(form.owner),
                                equipment: optionalText(form.equipment),
                                workstation: optionalText(form.workstation),
                                materialLot: optionalText(form.materialLot),
                                note: optionalText(form.note)
                              })
                            )
                            setSelectedId(created.id)
                            setShowCreate(false)
                            refresh()
                          }, '切割批次已生成，计划数量取自确认版本明细')
                        }
                      >
                        <Scissors size={14} /> 生成批次
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {batchesState.loading ? (
              <Skeleton className="h-20 w-full" />
            ) : batchesState.error ? (
              <EmptyState title="批次读取失败" description={batchesState.error} action={<Button variant="secondary" onClick={batchesState.reload}><RefreshCw size={14} /> 重试</Button>} />
            ) : batchesState.data.length === 0 ? (
              <EmptyState title="还没有切割批次" description="从已确认的板件版本生成第一个切割批次。" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {batchesState.data.map((batch) => {
                  const active = selectedBatch?.id === batch.id
                  return (
                    <button
                      key={batch.id}
                      type="button"
                      onClick={() => setSelectedId(batch.id)}
                      className={`rounded-ctl border p-3 text-left transition ${active ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:border-accent/50'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">{batch.batchNo}</span>
                        <Badge tone={batch.status === 'completed' ? 'ok' : batch.status === 'cancelled' ? 'danger' : 'cyan'}>{BATCH_STATUS_LABEL[batch.status]}</Badge>
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">
                        版本 {batch.revisionNo ?? '—'} · 计划 {formatQty(batch.totalPlanned)} · 已切 {formatQty(batch.totalCompleted)} · 报废 {formatQty(batch.totalScrapped)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        计划 {batch.plannedDate ?? '—'} · 责任人 {batch.owner ?? '—'} · 创建 {formatDateTime(batch.createdAt)}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </SectionCard>

          {selectedBatch && (
            <SectionCard
              title={`批次明细 · ${selectedBatch.batchNo}`}
              description={selectedBatch.status === 'cancelled' ? `批次已取消：${selectedBatch.note ?? '—'}` : '逐项填写切割结果；已切+报废≤计划数量，返工≤已切+报废。'}
              actions={
                selectedBatch.status === 'cancelled' ? null : confirmCancelId === selectedBatch.id ? (
                  <div className="flex items-center gap-2 text-[12px] text-danger">
                    确认取消该批次？已记录结果会保留
                    <Button variant="ghost" size="sm" onClick={() => setConfirmCancelId(null)}>再想想</Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await unwrap(window.api.business.production.cancelBatch(selectedBatch.id, '用户取消批次'))
                          setConfirmCancelId(null)
                          setSelectedId('')
                          refresh()
                        }, '批次已取消，记录保留')
                      }
                    >
                      确认取消
                    </Button>
                  </div>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmCancelId(selectedBatch.id)}>取消批次</Button>
                )
              }
            >
              <BatchDetail batch={selectedBatch} onChanged={refresh} />
            </SectionCard>
          )}
        </>
      )}
    </PageTemplate>
  )
}