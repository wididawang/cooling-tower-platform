import { useEffect, useMemo, useState } from 'react'
import { Download, FileUp, History, Lock, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Badge, Button, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import ReferenceProductionBoard from '@features/production/ui/ReferenceProductionBoard'
import { SectionCard, optionalText, parseOptionalNumber } from '@features/business/ui/BusinessUi'
import { unwrap, useApiData } from '@features/business/ui/useApiData'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type { ModelMasterRecord } from '@features/business/types'
import type { PartImportPreview, PartItem, PartRevision, ProductionEvent } from '@features/production/types'
import {
  BadgeFor,
  Field,
  NoProject,
  ProjectPicker,
  REVIEW_STATUS_LABEL,
  REVISION_STATUS_LABEL,
  ProductionFlow,
  formatDateTime,
  formatQty,
  useProductionProject
} from '@features/production/ui/ProductionShared'

const inp = 'h-9 w-full rounded-ctl border border-line bg-surface px-2.5 text-[13px] text-slate-900 outline-none focus:border-accent'

const EMPTY_PART = {
  partCode: '',
  name: '',
  modelId: '',
  towerModel: '',
  drawingNo: '',
  drawingVersion: '',
  drawingHash: '',
  material: '',
  thicknessMm: '',
  lengthMm: '',
  widthMm: '',
  qty: '1',
  unit: '件',
  note: ''
}

type PartForm = typeof EMPTY_PART

function emptyResult<T>(data: T): Promise<import('@shared/result').Result<T>> {
  return Promise.resolve({ ok: true, data })
}

export default function PartsPage(): JSX.Element {
  const { projects, projectId, setProjectId, loading: projectLoading } = useProductionProject()
  const revisionsState = useApiData<PartRevision[]>(
    () => (projectId ? window.api.business.production.revisions(projectId) : emptyResult([])),
    [],
    [projectId]
  )
  const modelsState = useApiData<ModelMasterRecord[]>(() => window.api.business.models.list(false), [])
  const [selectedId, setSelectedId] = useState('')
  const selectedRevision = useMemo(
    () => revisionsState.data.find((item) => item.id === selectedId) ?? revisionsState.data[0] ?? null,
    [revisionsState.data, selectedId]
  )
  const selectedRevisionId = selectedRevision?.id ?? ''
  const partsState = useApiData<PartItem[]>(
    () => (selectedRevisionId ? window.api.business.production.parts(selectedRevisionId) : emptyResult([])),
    [],
    [selectedRevisionId]
  )
  const timelineState = useApiData<ProductionEvent[]>(
    () => (projectId ? window.api.business.production.timeline(projectId) : emptyResult([])),
    [],
    [projectId]
  )

  const [revForm, setRevForm] = useState({ revisionNo: '', drawingNo: '', drawingVersion: '', drawingHash: '', note: '' })
  const [creatingRev, setCreatingRev] = useState(false)
  const [partForm, setPartForm] = useState<PartForm>(EMPTY_PART)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showPartForm, setShowPartForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PartImportPreview | null>(null)

  useEffect(() => {
    if (!selectedId && revisionsState.data.length > 0) setSelectedId(revisionsState.data[0].id)
  }, [revisionsState.data, selectedId])

  const refreshAll = (): void => {
    revisionsState.reload()
    partsState.reload()
    timelineState.reload()
  }

  const isDraft = selectedRevision?.status === 'draft'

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

  function startAddPart(): void {
    setEditingId(null)
    setPartForm({ ...EMPTY_PART })
    setShowPartForm(true)
  }

  function startEditPart(item: PartItem): void {
    setEditingId(item.id)
    setPartForm({
      partCode: item.partCode,
      name: item.name,
      modelId: item.modelId ?? '',
      towerModel: item.towerModel ?? '',
      drawingNo: item.drawingNo ?? '',
      drawingVersion: item.drawingVersion ?? '',
      drawingHash: item.drawingHash ?? '',
      material: item.material ?? '',
      thicknessMm: item.thicknessMm == null ? '' : String(item.thicknessMm),
      lengthMm: item.lengthMm == null ? '' : String(item.lengthMm),
      widthMm: item.widthMm == null ? '' : String(item.widthMm),
      qty: String(item.qty),
      unit: item.unit || '件',
      note: item.note ?? ''
    })
    setShowPartForm(true)
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="PARTS & REVISIONS"
        title="板件清单与版本"
        description="按项目维护板件清单草稿与已确认版本；确认后锁定，需要变更时复制为新版本。导入 Excel 先预览再人工确认，重复按编码+图号+版本判定。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ProjectPicker projects={projects} projectId={projectId} onChange={(id) => { setSelectedId(''); setPreview(null); setProjectId(id) }} />
            <Button
              variant="secondary"
              onClick={() =>
                void run(async () => {
                  const result = await unwrap(window.api.business.production.exportPartTemplate())
                  if (result.file) toastSuccess(`模板已导出：${result.file}`)
                })
              }
            >
              <Download size={14} /> 导出空模板
            </Button>
            <Button
              variant="secondary"
              disabled={!selectedRevision || !isDraft}
              title={!selectedRevision ? '先新建项目版本' : !isDraft ? '已确认版本锁定，请复制新版本后再导入' : ''}
              onClick={() =>
                void run(async () => {
                  const filePath = await unwrap(window.api.business.production.pickPartImportFile())
                  if (!filePath) return
                  const result = await unwrap(window.api.business.production.previewPartImport(filePath))
                  setPreview(result)
                  toastSuccess(`已读取 ${result.fileName}，共 ${result.totalRows} 行，请核对预览`)
                })
              }
            >
              <FileUp size={14} /> 导入 Excel
            </Button>
          </div>
        }
      
    >

      <ReferenceProductionBoard active="parts" />

      <ProductionFlow active="parts" />

      {!projectLoading && projects.length === 0 ? (
        <NoProject />
      ) : (
        <>
          <SectionCard
            title="版本列表"
            description="草稿可修改；确认后锁定并作为切割批次来源。项目级维护，不按系列固化。"
            actions={
              <Button variant="secondary" size="sm" onClick={() => setCreatingRev((value) => !value)}>
                <Plus size={14} /> 新建草稿版本
              </Button>
            }
          >
            {creatingRev && (
              <div className="mb-3 grid grid-cols-1 gap-2 rounded-ctl border border-line bg-raised/50 p-3 md:grid-cols-5">
                <Field label="版本号 *">
                  <input className={inp} placeholder="如 R1 / 2026-12-19" value={revForm.revisionNo} onChange={(e) => setRevForm({ ...revForm, revisionNo: e.target.value })} />
                </Field>
                <Field label="总图号">
                  <input className={inp} value={revForm.drawingNo} onChange={(e) => setRevForm({ ...revForm, drawingNo: e.target.value })} />
                </Field>
                <Field label="图纸版本">
                  <input className={inp} placeholder="如 A / V1.0" value={revForm.drawingVersion} onChange={(e) => setRevForm({ ...revForm, drawingVersion: e.target.value })} />
                </Field>
                <Field label="图纸哈希">
                  <input className={inp} value={revForm.drawingHash} onChange={(e) => setRevForm({ ...revForm, drawingHash: e.target.value })} />
                </Field>
                <Field label="备注">
                  <input className={inp} value={revForm.note} onChange={(e) => setRevForm({ ...revForm, note: e.target.value })} />
                </Field>
                <div className="md:col-span-5 flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setCreatingRev(false)}>取消</Button>
                  <Button
                    size="sm"
                    disabled={busy || !revForm.revisionNo.trim()}
                    onClick={() =>
                      void run(async () => {
                        const saved = await unwrap(
                          window.api.business.production.saveRevision({
                            projectId,
                            revisionNo: revForm.revisionNo.trim(),
                            drawingNo: optionalText(revForm.drawingNo),
                            drawingVersion: optionalText(revForm.drawingVersion),
                            drawingHash: optionalText(revForm.drawingHash),
                            note: optionalText(revForm.note)
                          })
                        )
                        setSelectedId(saved.id)
                        setCreatingRev(false)
                        setRevForm({ revisionNo: '', drawingNo: '', drawingVersion: '', drawingHash: '', note: '' })
                        refreshAll()
                      }, '已新建草稿版本')
                    }
                  >
                    保存版本
                  </Button>
                </div>
              </div>
            )}
            {revisionsState.loading ? (
              <Skeleton className="h-20 w-full" />
            ) : revisionsState.error ? (
              <EmptyState title="版本读取失败" description={revisionsState.error} action={<Button variant="secondary" onClick={revisionsState.reload}><RefreshCw size={14} /> 重试</Button>} />
            ) : revisionsState.data.length === 0 ? (
              <EmptyState title="还没有板件版本" description="先新建草稿版本，再手工添加板件或导入 Excel 板件清单。" action={<Button onClick={() => setCreatingRev(true)}><Plus size={14} /> 新建草稿版本</Button>} />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {revisionsState.data.map((rev) => {
                  const active = selectedRevision?.id === rev.id
                  return (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={() => { setSelectedId(rev.id); setPreview(null); setShowPartForm(false) }}
                      className={`rounded-ctl border p-3 text-left transition ${active ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:border-accent/50'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">{rev.revisionNo}</span>
                        <Badge tone={rev.status === 'confirmed' ? 'ok' : 'cyan'}>{REVISION_STATUS_LABEL[rev.status]}</Badge>
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">
                        {rev.itemCount} 项 · 数量 {formatQty(rev.totalQty)} · 已复核 {rev.approvedCount}/{rev.itemCount}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {rev.sourceType === 'import' ? `来源：导入 ${rev.sourceFilePath?.split(/[\\/]/).pop() ?? ''}` : '来源：手工录入'}
                        {rev.confirmedAt ? ` · 确认 ${formatDateTime(rev.confirmedAt)}` : ` · 创建 ${formatDateTime(rev.createdAt)}`}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </SectionCard>

          {selectedRevision && (
            <SectionCard
              title={`板件明细 · ${selectedRevision.revisionNo}`}
              description={
                selectedRevision.status === 'confirmed'
                  ? `已确认锁定，确认人 ${selectedRevision.confirmedBy ?? '—'}，时间 ${formatDateTime(selectedRevision.confirmedAt)}。需要修改请复制新版本。`
                  : '草稿状态：可增删改、复核；确认后锁定不可修改。驳回项未处理前不能确认。'
              }
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  {selectedRevision.status === 'draft' ? (
                    <>
                      <Button variant="secondary" size="sm" onClick={startAddPart}><Plus size={14} /> 新增板件</Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void run(async () => {
                            const saved = await unwrap(window.api.business.production.confirmRevision(selectedRevision.id, '本机操作人'))
                            toastSuccess(`版本 ${saved.revisionNo} 已确认锁定`)
                            refreshAll()
                          })
                        }
                      >
                        <Lock size={14} /> 确认锁定
                      </Button>
                    </>
                  ) : null}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void run(async () => {
                        const saved = await unwrap(window.api.business.production.cloneRevision(selectedRevision.id))
                        setSelectedId(saved.id)
                        setPreview(null)
                        refreshAll()
                      }, '已复制为新草稿版本，可继续修改')
                    }
                  >
                    <History size={14} /> 复制为新版本
                  </Button>
                </div>
              }
            >
              {showPartForm && isDraft && (
                <div className="mb-3 rounded-ctl border border-line bg-raised/50 p-3">
                  <div className="mb-2 text-[13px] font-medium text-slate-800">{editingId ? '编辑板件' : '新增板件'}</div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
                    <Field label="板件编码 *">
                      <input className={inp} value={partForm.partCode} onChange={(e) => setPartForm({ ...partForm, partCode: e.target.value })} />
                    </Field>
                    <Field label="名称 *">
                      <input className={inp} value={partForm.name} onChange={(e) => setPartForm({ ...partForm, name: e.target.value })} />
                    </Field>
                    <Field label="标准型号（关联主数据）">
                      <select
                        className={inp}
                        value={partForm.modelId}
                        onChange={(e) => {
                          const id = e.target.value
                          const model = modelsState.data.find((item) => item.id === id)
                          setPartForm({ ...partForm, modelId: id, towerModel: model?.modelCode ?? partForm.towerModel })
                        }}
                      >
                        <option value="">不关联 / 手工填写</option>
                        {modelsState.data.map((model) => <option key={model.id} value={model.id}>{model.modelCode}</option>)}
                      </select>
                    </Field>
                    <Field label="塔型/型号（可手填写法）">
                      <input className={inp} value={partForm.towerModel} onChange={(e) => setPartForm({ ...partForm, towerModel: e.target.value })} />
                    </Field>
                    <Field label="图号">
                      <input className={inp} value={partForm.drawingNo} onChange={(e) => setPartForm({ ...partForm, drawingNo: e.target.value })} />
                    </Field>
                    <Field label="图纸版本">
                      <input className={inp} value={partForm.drawingVersion} onChange={(e) => setPartForm({ ...partForm, drawingVersion: e.target.value })} />
                    </Field>
                    <Field label="图纸哈希">
                      <input className={inp} value={partForm.drawingHash} onChange={(e) => setPartForm({ ...partForm, drawingHash: e.target.value })} />
                    </Field>
                    <Field label="材质规格">
                      <input className={inp} placeholder="如 Q235B / 304" value={partForm.material} onChange={(e) => setPartForm({ ...partForm, material: e.target.value })} />
                    </Field>
                    <Field label="厚度 mm">
                      <input className={inp} inputMode="decimal" value={partForm.thicknessMm} onChange={(e) => setPartForm({ ...partForm, thicknessMm: e.target.value })} />
                    </Field>
                    <Field label="长度 mm">
                      <input className={inp} inputMode="decimal" value={partForm.lengthMm} onChange={(e) => setPartForm({ ...partForm, lengthMm: e.target.value })} />
                    </Field>
                    <Field label="宽度 mm">
                      <input className={inp} inputMode="decimal" value={partForm.widthMm} onChange={(e) => setPartForm({ ...partForm, widthMm: e.target.value })} />
                    </Field>
                    <Field label="数量 *">
                      <input className={inp} inputMode="decimal" value={partForm.qty} onChange={(e) => setPartForm({ ...partForm, qty: e.target.value })} />
                    </Field>
                    <Field label="单位">
                      <input className={inp} value={partForm.unit} onChange={(e) => setPartForm({ ...partForm, unit: e.target.value })} />
                    </Field>
                    <Field label="备注" className="col-span-2 md:col-span-3">
                      <input className={inp} value={partForm.note} onChange={(e) => setPartForm({ ...partForm, note: e.target.value })} />
                    </Field>
                  </div>
                  <div className="mt-2 flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setShowPartForm(false)}>取消</Button>
                    <Button
                      size="sm"
                      disabled={busy || !partForm.partCode.trim() || !partForm.name.trim()}
                      onClick={() =>
                        void run(async () => {
                          const qty = parseOptionalNumber(partForm.qty)
                          if (qty == null || qty <= 0) throw new Error('数量必须大于 0')
                          await unwrap(
                            window.api.business.production.savePart({
                              id: editingId ?? undefined,
                              revisionId: selectedRevision.id,
                              modelId: optionalText(partForm.modelId),
                              towerModel: optionalText(partForm.towerModel),
                              drawingNo: optionalText(partForm.drawingNo),
                              drawingVersion: optionalText(partForm.drawingVersion),
                              drawingHash: optionalText(partForm.drawingHash),
                              partCode: partForm.partCode.trim(),
                              name: partForm.name.trim(),
                              material: optionalText(partForm.material),
                              thicknessMm: parseOptionalNumber(partForm.thicknessMm),
                              lengthMm: parseOptionalNumber(partForm.lengthMm),
                              widthMm: parseOptionalNumber(partForm.widthMm),
                              qty,
                              unit: optionalText(partForm.unit) ?? '件',
                              note: optionalText(partForm.note)
                            })
                          )
                          setShowPartForm(false)
                          refreshAll()
                        }, editingId ? '板件已更新' : '板件已添加')
                      }
                    >
                      保存
                    </Button>
                  </div>
                </div>
              )}

              {preview && isDraft && (
                <div className="mb-3 rounded-ctl border border-accent/40 bg-accent/5 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] text-slate-800">
                      导入预览：<b>{preview.fileName}</b> · 工作表「{preview.sheetName}」· 有效 {preview.rows.length} 行、异常 {preview.invalidRows.length} 行（共 {preview.totalRows} 行）
                    </div>
                    <div className="flex gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>取消导入</Button>
                      <Button
                        size="sm"
                        disabled={busy || preview.rows.length === 0}
                        onClick={() =>
                          void run(async () => {
                            const result = await unwrap(
                              window.api.business.production.applyPartImport({
                                projectId,
                                revisionId: selectedRevision.id,
                                sourceFilePath: preview.filePath,
                                rows: preview.rows
                              })
                            )
                            setPreview(null)
                            refreshAll()
                            toastSuccess(`已导入 ${result.inserted} 行，跳过重复 ${result.skipped} 行`)
                          })
                        }
                      >
                        <Upload size={14} /> 确认导入到 {selectedRevision.revisionNo}
                      </Button>
                    </div>
                  </div>
                  {preview.invalidRows.length > 0 && (
                    <div className="mt-2 max-h-28 overflow-auto rounded border border-danger/30 bg-danger/5 p-2 text-[12px] text-danger">
                      {preview.invalidRows.map((item) => <div key={`${item.rowNumber}-${item.message}`}>第 {item.rowNumber} 行：{item.message}</div>)}
                    </div>
                  )}
                  <div className="mt-2 max-h-64 overflow-auto">
                    <table className="w-full min-w-[760px] text-left text-[12px]">
                      <thead className="text-slate-500">
                        <tr><th className="py-1">行号</th><th>板件编码</th><th>名称</th><th>型号/匹配</th><th>图号</th><th>版本</th><th>数量</th><th>单位</th></tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row) => (
                          <tr key={`${row.rowNumber}-${row.partCode}`} className="border-t border-line/60">
                            <td className="py-1">{row.rowNumber}</td>
                            <td>{row.partCode}</td>
                            <td>{row.name}</td>
                            <td>{row.towerModel ?? '—'}{row.modelId ? <span className="ml-1 text-ok">已匹配</span> : row.towerModel ? <span className="ml-1 text-warn">未匹配</span> : ''}</td>
                            <td>{row.drawingNo ?? '—'}</td>
                            <td>{row.drawingVersion ?? '—'}</td>
                            <td>{formatQty(row.qty)}</td>
                            <td>{row.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {partsState.loading ? (
                <Skeleton className="h-24 w-full" />
              ) : partsState.error ? (
                <EmptyState title="板件读取失败" description={partsState.error} action={<Button variant="secondary" onClick={partsState.reload}>重试</Button>} />
              ) : partsState.data.length === 0 ? (
                <EmptyState title="这个版本还没有板件" description="可手工新增，或先导出空模板填写后导入 Excel。" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1080px] text-left text-[12px]">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-2">板件编码</th><th>名称</th><th>型号</th><th>图号/版本</th><th>材质规格</th><th>尺寸(mm)</th><th>数量</th><th>来源</th><th>复核</th>{isDraft && <th className="text-right">操作</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {partsState.data.map((part) => (
                        <tr key={part.id} className="border-t border-line/60 align-top">
                          <td className="py-2 font-medium text-slate-800">{part.partCode}</td>
                          <td>{part.name}</td>
                          <td>{part.towerModel ?? '—'}{part.modelId ? <span className="ml-1 text-[10px] text-slate-400">主数据</span> : ''}</td>
                          <td>{part.drawingNo ?? '—'}{part.drawingVersion ? ` / ${part.drawingVersion}` : ''}</td>
                          <td>{part.material ?? '—'}</td>
                          <td>{[part.thicknessMm, part.lengthMm, part.widthMm].some((v) => v != null) ? `${part.thicknessMm ?? '—'}×${part.lengthMm ?? '—'}×${part.widthMm ?? '—'}` : '—'}</td>
                          <td>{formatQty(part.qty)} {part.unit}</td>
                          <td>{part.sourceType === 'import' ? '导入' : '手工'}</td>
                          <td><BadgeFor status={part.reviewStatus} /></td>
                          {isDraft && (
                            <td className="py-2 text-right">
                              <div className="flex justify-end gap-1">
                                {part.reviewStatus !== 'approved' && (
                                  <Button variant="ghost" size="sm" onClick={() => void run(async () => { await unwrap(window.api.business.production.setPartReview(part.id, 'approved')); refreshAll() })}>通过</Button>
                                )}
                                {part.reviewStatus !== 'rejected' && (
                                  <Button variant="ghost" size="sm" onClick={() => void run(async () => { await unwrap(window.api.business.production.setPartReview(part.id, 'rejected')); refreshAll() })}>驳回</Button>
                                )}
                                <Button variant="ghost" size="sm" title="编辑" onClick={() => startEditPart(part)}><Pencil size={13} /></Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  title="删除"
                                  onClick={() =>
                                    void run(async () => {
                                      await unwrap(window.api.business.production.deletePart(part.id))
                                      refreshAll()
                                    }, '板件已删除')
                                  }
                                >
                                  <Trash2 size={13} />
                                </Button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-2 text-[11px] text-slate-400">
                    复核状态：{Object.entries(REVIEW_STATUS_LABEL).map(([key, label]) => `${label}=${partsState.data.filter((p) => p.reviewStatus === key).length}`).join(' / ')}
                  </div>
                </div>
              )}
            </SectionCard>
          )}

          <SectionCard title="项目生产事件" description="板件、切割、组装的关键操作按时间倒序留痕，作为项目生产时间线。">
            {timelineState.data.length === 0 ? (
              <div className="text-[12px] text-slate-400">暂无生产事件</div>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-auto">
                {timelineState.data.map((event) => (
                  <div key={event.id} className="flex flex-wrap items-baseline gap-2 border-b border-line/50 pb-1.5 text-[12px]">
                    <span className="w-36 shrink-0 text-slate-400">{formatDateTime(event.createdAt)}</span>
                    <Badge tone="cyan">{event.entityType}</Badge>
                    <span className="font-medium text-slate-800">{event.action}</span>
                    <span className="text-slate-600">{event.detail}</span>
                    <span className="text-slate-400">· {event.operator ?? '本机操作人'}</span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </>
      )}
    </PageTemplate>
  )
}