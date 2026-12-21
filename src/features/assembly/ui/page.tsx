import { useEffect, useMemo, useState } from 'react'
import { ClipboardList, Download, ImagePlus, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { Badge, Button, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import ReferenceProductionBoard from '@features/production/ui/ReferenceProductionBoard'
import { SectionCard, optionalText } from '@features/business/ui/BusinessUi'
import { unwrap, useApiData } from '@features/business/ui/useApiData'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type {
  AssemblyItem,
  AssemblyItemResult,
  AssemblyRecord,
  AssemblyTemplate,
  CuttingBatch
} from '@features/production/types'
import {
  ASSEMBLY_RESULT_LABEL,
  ASSEMBLY_STATUS_LABEL,
  Field,
  NoProject,
  ProductionFlow,
  ProjectPicker,
  formatDateTime,
  useProductionProject
} from '@features/production/ui/ProductionShared'

const inp = 'h-9 w-full rounded-ctl border border-line bg-surface px-2.5 text-[13px] text-slate-900 outline-none focus:border-accent'

function emptyResult<T>(data: T): Promise<import('@shared/result').Result<T>> {
  return Promise.resolve({ ok: true, data })
}

function AssemblyItemRow({
  item,
  projectId,
  editable,
  onSaved
}: {
  item: AssemblyItem
  projectId: string
  editable: boolean
  onSaved: () => void
}): JSX.Element {
  const [result, setResult] = useState<AssemblyItemResult>(item.result)
  const [note, setNote] = useState(item.note ?? '')
  const [photoPath, setPhotoPath] = useState(item.photoPath ?? '')
  const [checkedBy, setCheckedBy] = useState(item.checkedBy ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setResult(item.result)
    setNote(item.note ?? '')
    setPhotoPath(item.photoPath ?? '')
    setCheckedBy(item.checkedBy ?? '')
  }, [item])

  const needsReason = result === 'fail' || result === 'waived'
  const tone = item.result === 'pass' ? 'ok' : item.result === 'fail' ? 'danger' : item.result === 'waived' ? 'warn' : 'muted'

  return (
    <div className="rounded-ctl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-[200px] flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-slate-900">
            {item.title}
            {item.required ? <Badge tone="cyan">必检</Badge> : <Badge tone="muted">选检</Badge>}
            <Badge tone={tone}>{ASSEMBLY_RESULT_LABEL[item.result]}</Badge>
          </div>
          {item.checkedAt ? (
            <div className="mt-0.5 text-[11px] text-slate-400">
              检查人 {item.checkedBy ?? '—'} · {formatDateTime(item.checkedAt)}
            </div>
          ) : null}
        </div>
        {!editable ? null : (
          <div className="flex flex-wrap items-center gap-1.5">
            {(['pass', 'fail', 'waived'] as AssemblyItemResult[]).map((value) => (
              <Button
                key={value}
                size="sm"
                variant={result === value ? 'primary' : 'secondary'}
                onClick={() => setResult(value)}
              >
                {ASSEMBLY_RESULT_LABEL[value]}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3">
        <Field label={needsReason ? '原因 / 备注 *' : '备注'}>
          <input className={inp} disabled={!editable} value={note} placeholder={needsReason ? '不合格或豁免必须填写原因' : '可选'} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label="检查人 / 处理人">
          <input className={inp} disabled={!editable} placeholder="自由填写，记录本机操作人" value={checkedBy} onChange={(e) => setCheckedBy(e.target.value)} />
        </Field>
        <Field label="照片 / 证据（归档到项目 06_组装记录）">
          <div className="flex gap-1.5">
            <input className={inp} disabled={!editable} value={photoPath} placeholder="照片相对路径或说明" onChange={(e) => setPhotoPath(e.target.value)} />
            {editable && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                title="选择照片"
                onClick={async () => {
                  setBusy(true)
                  try {
                    const picked = await unwrap(window.api.business.production.pickAssemblyEvidence(projectId))
                    if (picked) {
                      setPhotoPath(picked.relPath)
                      toastSuccess(`照片已归档：${picked.fileName}`)
                    }
                  } catch (error) {
                    toastError(error instanceof Error ? error.message : '照片归档失败')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                <ImagePlus size={14} />
              </Button>
            )}
          </div>
        </Field>
      </div>

      {editable ? (
        <div className="mt-2 flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await unwrap(
                  window.api.business.production.updateAssemblyItem({
                    id: item.id,
                    result,
                    note: optionalText(note),
                    photoPath: optionalText(photoPath),
                    checkedBy: optionalText(checkedBy)
                  })
                )
                toastSuccess(`「${item.title}」已保存为${ASSEMBLY_RESULT_LABEL[result]}`)
                onSaved()
              } catch (error) {
                toastError(error instanceof Error ? error.message : '保存失败')
              } finally {
                setBusy(false)
              }
            }}
          >
            保存该项
          </Button>
        </div>
      ) : item.photoPath ? (
        <div className="mt-1 text-[11px] text-slate-400">照片：{item.photoPath}</div>
      ) : null}
    </div>
  )
}

function AssemblyDetail({
  record,
  onChanged
}: {
  record: AssemblyRecord
  onChanged: () => void
}): JSX.Element {
  const [signoffName, setSignoffName] = useState(record.owner ?? '')
  const [waivedBy, setWaivedBy] = useState('')
  const [waiveReason, setWaiveReason] = useState('')
  const [busy, setBusy] = useState(false)
  const editable = record.status === 'open'

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await action()
      onChanged()
    } catch (error) {
      toastError(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-600">
        <span>批次：<b className="text-slate-900">{record.batchNo ?? '—'}</b></span>
        <span>模板：{record.templateId ? '项目检查表' : '默认模板'}</span>
        <span>责任人：{record.owner ?? '—'}</span>
        <Badge tone={record.status === 'completed' ? 'ok' : record.status === 'waived' ? 'warn' : 'cyan'}>{ASSEMBLY_STATUS_LABEL[record.status]}</Badge>
        <span>待检查 {record.pendingCount} · 不合格 {record.failedCount} · 豁免 {record.waivedItemCount}</span>
        <Button
          size="sm"
          variant="secondary"
          onClick={async () => {
            try {
              const result = await unwrap(window.api.business.production.exportAssemblyExcel(record.id))
              if (result.file) toastSuccess(`签核摘要已导出：${result.file}`)
            } catch (error) {
              toastError(error instanceof Error ? error.message : '导出失败')
            }
          }}
        >
          <Download size={14} /> 导出签核摘要
        </Button>
      </div>
      {record.note ? <div className="text-[12px] text-slate-500">备注：{record.note}</div> : null}
      {record.status === 'completed' ? (
        <div className="rounded-ctl border border-ok/30 bg-ok/5 p-2 text-[12px] text-slate-700">
          已签核：{record.signoffName} · {formatDateTime(record.signoffAt)}（{record.completedAt ? `完成 ${formatDateTime(record.completedAt)}` : ''}）
        </div>
      ) : null}
      {record.status === 'waived' ? (
        <div className="rounded-ctl border border-warn/40 bg-warn/5 p-2 text-[12px] text-slate-700">
          豁免签核：{record.waivedBy} · {formatDateTime(record.completedAt)}，原因：{record.waiveReason ?? '—'}。未检查项保留原状态，不会伪装为合格。
        </div>
      ) : null}

      <div className="space-y-2">
        {record.items.map((item) => (
          <AssemblyItemRow key={`${item.id}-${item.checkedAt ?? ''}-${item.result}`} item={item} projectId={record.projectId} editable={editable} onSaved={onChanged} />
        ))}
      </div>

      {editable ? (
        <div className="grid grid-cols-1 gap-3 rounded-ctl border border-line bg-raised/40 p-3 md:grid-cols-2">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-slate-800"><ShieldCheck size={15} /> 正常签核</div>
            <div className="flex gap-2">
              <input className={inp} placeholder="签核人姓名 *" value={signoffName} onChange={(e) => setSignoffName(e.target.value)} />
              <Button
                size="sm"
                disabled={busy || !signoffName.trim()}
                onClick={() =>
                  void run(async () => {
                    await unwrap(window.api.business.production.signOffAssembly(record.id, signoffName.trim()))
                    toastSuccess('组装记录已签核完成')
                  })
                }
              >
                签核完成
              </Button>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">必须所有必检项为「合格」或「豁免」，存在待检查/不合格项会被拦截。</div>
          </div>
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-slate-800">豁免签核</div>
            <div className="grid grid-cols-2 gap-2">
              <input className={inp} placeholder="豁免人 *" value={waivedBy} onChange={(e) => setWaivedBy(e.target.value)} />
              <input className={inp} placeholder="豁免原因 *" value={waiveReason} onChange={(e) => setWaiveReason(e.target.value)} />
            </div>
            <div className="mt-1.5 flex justify-end">
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !waivedBy.trim() || !waiveReason.trim()}
                onClick={() =>
                  void run(async () => {
                    await unwrap(window.api.business.production.waiveAssembly({ id: record.id, waivedBy: waivedBy.trim(), reason: waiveReason.trim() }))
                    toastSuccess('已按豁免签核留痕，未完成项保留原状态')
                  })
                }
              >
                豁免签核
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default function AssemblyPage(): JSX.Element {
  const { projects, projectId, setProjectId, loading: projectLoading } = useProductionProject()
  const templatesState = useApiData<AssemblyTemplate[]>(
    () => (projectId ? window.api.business.production.templates(projectId) : emptyResult([])),
    [],
    [projectId]
  )
  const recordsState = useApiData<AssemblyRecord[]>(
    () => (projectId ? window.api.business.production.assemblyRecords(projectId) : emptyResult([])),
    [],
    [projectId]
  )
  const batchesState = useApiData<CuttingBatch[]>(
    () => (projectId ? window.api.business.production.batches(projectId) : emptyResult([])),
    [],
    [projectId]
  )

  const [selectedId, setSelectedId] = useState('')
  const selectedRecord = useMemo(
    () => recordsState.data.find((item) => item.id === selectedId) ?? recordsState.data[0] ?? null,
    [recordsState.data, selectedId]
  )
  const availableBatches = useMemo(() => {
    const used = new Set(recordsState.data.map((record) => record.batchId))
    return batchesState.data.filter((batch) => batch.status !== 'cancelled' && !used.has(batch.id))
  }, [batchesState.data, recordsState.data])

  const [createForm, setCreateForm] = useState({ batchId: '', templateId: '', title: '', owner: '', note: '' })
  const [showCreate, setShowCreate] = useState(false)
  const [tplForm, setTplForm] = useState({ name: '', lines: '板件数量与规格核对\n外观与尺寸检查\n组装完整性检查\n标识与铭牌核对\n照片/证据归档确认', note: '' })
  const [showTpl, setShowTpl] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!selectedId && recordsState.data.length > 0) setSelectedId(recordsState.data[0].id)
  }, [recordsState.data, selectedId])

  useEffect(() => {
    if (!createForm.batchId && availableBatches.length > 0) {
      const firstBatch = availableBatches[0]
      setCreateForm((prev) => ({ ...prev, batchId: firstBatch.id, title: prev.title || `组装核对 · ${firstBatch.batchNo}` }))
    }
  }, [availableBatches, createForm.batchId])

  const refresh = (): void => {
    recordsState.reload()
    templatesState.reload()
    batchesState.reload()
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
        eyebrow="ASSEMBLY CHECKLIST"
        title="组装核对"
        description="按项目维护人工检查表模板，按切割批次生成组装记录；逐项记录合格/不合格/不适用（豁免），异常和豁免必须填原因与处理人，可挂项目归档照片；所有必检项完成后方可签核。"
        actions={<ProjectPicker projects={projects} projectId={projectId} onChange={(id) => { setSelectedId(''); setProjectId(id) }} />}
      
    >

      <ReferenceProductionBoard active="assembly" />

      <ProductionFlow active="assembly" />

      {!projectLoading && projects.length === 0 ? (
        <NoProject />
      ) : (
        <>
          <SectionCard
            title="检查表模板与记录"
            description="默认提供项目级 5 项检查表；也可以按项目新增自定义模板。"
            actions={
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setShowTpl((v) => !v)}><ClipboardList size={14} /> 新建模板</Button>
                <Button variant="secondary" size="sm" onClick={() => setShowCreate((v) => !v)}><Plus size={14} /> 新建组装记录</Button>
              </div>
            }
          >
            {showTpl && (
              <div className="mb-3 rounded-ctl border border-line bg-raised/50 p-3">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  <Field label="模板名称 *">
                    <input className={inp} placeholder="如 标准组装核对表" value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} />
                  </Field>
                  <Field label="备注" className="md:col-span-2">
                    <input className={inp} value={tplForm.note} onChange={(e) => setTplForm({ ...tplForm, note: e.target.value })} />
                  </Field>
                  <Field label="检查项（每行一项，全部为必检）" className="md:col-span-3">
                    <textarea rows={5} className="w-full rounded-ctl border border-line bg-surface p-2 text-[13px] text-slate-900 outline-none focus:border-accent" value={tplForm.lines} onChange={(e) => setTplForm({ ...tplForm, lines: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setShowTpl(false)}>取消</Button>
                  <Button
                    size="sm"
                    disabled={busy || !tplForm.name.trim() || !tplForm.lines.trim()}
                    onClick={() =>
                      void run(async () => {
                        const items = tplForm.lines.split('\n').map((line) => line.trim()).filter(Boolean).map((title) => ({ title, required: true }))
                        if (items.length === 0) throw new Error('至少填写一个检查项')
                        await unwrap(window.api.business.production.saveTemplate({ projectId, name: tplForm.name.trim(), note: optionalText(tplForm.note), items }))
                        setShowTpl(false)
                        setTplForm({ name: '', lines: '', note: '' })
                        templatesState.reload()
                      }, '检查表模板已保存')
                    }
                  >
                    保存模板
                  </Button>
                </div>
              </div>
            )}

            {showCreate && (
              <div className="mb-3 rounded-ctl border border-line bg-raised/50 p-3">
                {availableBatches.length === 0 ? (
                  <div className="text-[12px] text-warn">当前项目没有待核对的切割批次（不存在批次，或所有批次都已生成组装记录/已取消）。请先到「切割批次」创建批次。</div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
                      <Field label="切割批次 *" className="xl:col-span-2">
                        <select
                          className={inp}
                          value={createForm.batchId}
                          onChange={(e) => {
                            const batch = availableBatches.find((item) => item.id === e.target.value)
                            setCreateForm({ ...createForm, batchId: e.target.value, title: batch ? `组装核对 · ${batch.batchNo}` : createForm.title })
                          }}
                        >
                          {availableBatches.map((batch) => <option key={batch.id} value={batch.id}>{batch.batchNo}（版本 {batch.revisionNo ?? '—'}）</option>)}
                        </select>
                      </Field>
                      <Field label="检查表模板" className="xl:col-span-2">
                        <select className={inp} value={createForm.templateId} onChange={(e) => setCreateForm({ ...createForm, templateId: e.target.value })}>
                          <option value="">默认 5 项检查表</option>
                          {templatesState.data.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}（{tpl.items.length} 项）</option>)}
                        </select>
                      </Field>
                      <Field label="标题" className="xl:col-span-2">
                        <input className={inp} value={createForm.title} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} />
                      </Field>
                      <Field label="责任人">
                        <input className={inp} placeholder="自由填写" value={createForm.owner} onChange={(e) => setCreateForm({ ...createForm, owner: e.target.value })} />
                      </Field>
                      <Field label="备注" className="md:col-span-2 xl:col-span-3">
                        <input className={inp} value={createForm.note} onChange={(e) => setCreateForm({ ...createForm, note: e.target.value })} />
                      </Field>
                    </div>
                    <div className="mt-2 flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setShowCreate(false)}>取消</Button>
                      <Button
                        size="sm"
                        disabled={busy || !createForm.batchId}
                        onClick={() =>
                          void run(async () => {
                            const created = await unwrap(
                              window.api.business.production.createAssemblyRecord({
                                batchId: createForm.batchId,
                                templateId: optionalText(createForm.templateId),
                                title: optionalText(createForm.title),
                                owner: optionalText(createForm.owner),
                                note: optionalText(createForm.note)
                              })
                            )
                            setSelectedId(created.id)
                            setShowCreate(false)
                            setCreateForm({ batchId: '', templateId: '', title: '', owner: '', note: '' })
                            refresh()
                          }, '组装核对记录已生成')
                        }
                      >
                        生成记录
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {recordsState.loading ? (
              <Skeleton className="h-20 w-full" />
            ) : recordsState.error ? (
              <EmptyState title="组装记录读取失败" description={recordsState.error} action={<Button variant="secondary" onClick={recordsState.reload}><RefreshCw size={14} /> 重试</Button>} />
            ) : recordsState.data.length === 0 ? (
              <EmptyState title="还没有组装核对记录" description="从切割批次生成组装核对记录，逐项检查后再签核。" />
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {recordsState.data.map((record) => {
                  const active = selectedRecord?.id === record.id
                  return (
                    <button
                      key={record.id}
                      type="button"
                      onClick={() => setSelectedId(record.id)}
                      className={`rounded-ctl border p-3 text-left transition ${active ? 'border-accent bg-accent/5' : 'border-line bg-surface hover:border-accent/50'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">{record.title}</span>
                        <Badge tone={record.status === 'completed' ? 'ok' : record.status === 'waived' ? 'warn' : 'cyan'}>{ASSEMBLY_STATUS_LABEL[record.status]}</Badge>
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">批次 {record.batchNo ?? '—'} · 待检 {record.pendingCount} · 不合格 {record.failedCount} · 豁免 {record.waivedItemCount}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">创建 {formatDateTime(record.createdAt)}{record.signoffName ? ` · 签核人 ${record.signoffName}` : ''}</div>
                    </button>
                  )
                })}
              </div>
            )}
          </SectionCard>

          {selectedRecord && (
            <SectionCard title={`核对明细 · ${selectedRecord.title}`} description="每项保存后刷新汇总；正常签核前需所有必检项合格或豁免。">
              <AssemblyDetail record={selectedRecord} onChanged={refresh} />
            </SectionCard>
          )}

          <SectionCard title="项目检查表模板" description="按项目维护；保留已建模板供后续批次复用。">
            {templatesState.data.length === 0 ? (
              <div className="text-[12px] text-slate-400">暂无自定义模板（新建记录时默认使用 5 项标准检查表）</div>
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {templatesState.data.map((tpl) => (
                  <div key={tpl.id} className="rounded-ctl border border-line bg-surface p-3 text-[12px]">
                    <div className="font-medium text-slate-800">{tpl.name}</div>
                    <div className="mt-1 text-slate-500">{tpl.items.map((item) => item.title).join(' / ')}</div>
                    {tpl.note ? <div className="mt-1 text-slate-400">{tpl.note}</div> : null}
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