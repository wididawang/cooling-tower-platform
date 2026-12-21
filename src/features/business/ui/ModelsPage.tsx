import { useMemo, useState } from 'react'
import { Download, GitMerge, Layers3, Plus, RefreshCw, RotateCcw, ScanSearch, Upload } from 'lucide-react'
import { Badge, Button, ConfirmDialog, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import { SectionCard } from './BusinessUi'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type { ModelBackfillBatchRecord, Result } from '@shared/types'
import { useApiData } from './useApiData'

interface ModelRow {
  id: string
  modelCode: string
  normKey: string
  status: 'active' | 'merged' | 'retired'
  mergedInto: string | null
  note: string | null
  aliases: string[]
}

interface CandidateGroup {
  normKey: string
  rawTexts: string[]
  occurrences: number
  sources: { table: string; label: string; count: number }[]
  suggestedModelId: string | null
  suggestedModelCode: string | null
  reason: 'alias' | 'same_norm_new' | 'unresolved'
}

interface MergePreview {
  from: { id: string; modelCode: string; status: string }
  to: { id: string; modelCode: string; status: string }
  impacts: { table: string; label: string; count: number }[]
  totalRows: number
  aliasCount: number
  projectMentions: { towerType: number; towerGroups: number }
  sampleRowIds: { table: string; id: string }[]
}

interface MergeBatchRecord {
  id: string
  fromModelCode: string
  toModelCode: string
  operator: string | null
  rolledBackAt: string | null
  note: string | null
  createdAt: string
  itemCount: number
  aliasCount: number
}

interface ReferenceAudit {
  generatedAt: string
  sources: {
    table: string
    label: string
    page: string
    importEntry: string
    totalRows: number
    missingModelId: number
    mergedRefs: number
    invalidFk: number
  }[]
  duplicateNormKeys: { normKey: string; modelCodes: string[] }[]
  aliasConflicts: { normAlias: string; alias: string; modelCodes: string[] }[]
  mergedModels: { id: string; modelCode: string; mergedInto: string | null }[]
  projectsReadOnlyCandidates: { towerType: number; towerGroups: number; note: string }
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export default function ModelsPage(): JSX.Element {
  const models = useApiData<ModelRow[]>(() => window.api.business.models.list(true), [])
  const candidates = useApiData<CandidateGroup[]>(() => window.api.business.models.scan(), [])
  const batches = useApiData<ModelBackfillBatchRecord[]>(() => window.api.business.models.batches(), [])
  const projectCandidates = useApiData<CandidateGroup[]>(() => window.api.business.models.projectCandidates(), [])
  const audit = useApiData<ReferenceAudit | null>(() => window.api.business.models.referenceAudit(), null)
  const mergeBatches = useApiData<MergeBatchRecord[]>(() => window.api.business.models.mergeBatches(), [])
  const [mergePreview, setMergePreview] = useState<MergePreview | null>(null)
  const [mergeRollbackTarget, setMergeRollbackTarget] = useState<MergeBatchRecord | null>(null)
  const [code, setCode] = useState('')
  const [aliasInputs, setAliasInputs] = useState<Record<string, string>>({})
  const [newCodes, setNewCodes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [mergeFrom, setMergeFrom] = useState('')
  const [mergeTo, setMergeTo] = useState('')
  const [mergeConfirm, setMergeConfirm] = useState(false)
  const [rollbackTarget, setRollbackTarget] = useState<ModelBackfillBatchRecord | null>(null)

  const activeModels = useMemo(() => models.data.filter((model) => model.status === 'active'), [models.data])
  const modelName = (id: string | null): string => models.data.find((model) => model.id === id)?.modelCode ?? '—'

  async function run(action: () => Promise<Result<unknown>>, okMessage: string): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    try {
      const result = await action()
      if (!result.ok) {
        toastError(result.error ?? '操作失败')
        return false
      }
      if (okMessage) toastSuccess(okMessage)
      models.reload()
      candidates.reload()
      batches.reload()
      projectCandidates.reload()
      audit.reload()
      mergeBatches.reload()
      return true
    } catch (error) {
      toastError(messageOf(error, '操作失败'))
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="MODEL MASTER DATA"
        title="型号主数据"
        description="统一管理冷却塔标准型号、别名与业务引用；治理扫描只做候选提示，确认后才回填，原文本保留，回填按批次记录并可回滚。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              icon={<Download size={14} />}
              disabled={busy}
              onClick={() => {
                void run(async () => {
                  const result = await window.api.business.models.exportCsv()
                  if (result.ok && result.data.file) toastSuccess(`已导出候选映射表：${result.data.file}`)
                  return result
                }, '')
              }}
            >
              导出候选 CSV
            </Button>
            <Button
              icon={<Upload size={14} />}
              disabled={busy}
              onClick={() => {
                void run(async () => {
                  const result = await window.api.business.models.importCsv()
                  if (!result.ok) return result
                  if (result.data.canceled || !result.data.result) return { ok: true as const, data: null }
                  const outcome = result.data.result
                  toastSuccess(`映射导入完成：回填 ${outcome.updatedRows} 行，新建型号 ${outcome.createdModels.length} 个，跳过 ${outcome.skipped.length} 项`)
                  return { ok: true as const, data: outcome }
                }, '')
              }}
            >
              导入映射 CSV
            </Button>
            <Button icon={<RefreshCw size={14} />} onClick={() => { models.reload(); candidates.reload(); batches.reload(); projectCandidates.reload(); audit.reload(); mergeBatches.reload() }}>
              重新扫描
            </Button>
          </div>
        }
      
    >

      <SectionCard title="新增标准型号" description="型号写法归一化后唯一；不确定是否为同一型号时，先建独立型号，确认后再合并。">
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="标准型号写法"
            className="h-9 w-64 rounded-ctl border border-line bg-surface px-3 text-[13px] text-slate-900 outline-none focus:border-accent"
            placeholder="例如：KBL-350T"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button
            variant="primary"
            icon={<Plus size={14} />}
            disabled={busy || !code.trim()}
            onClick={() => {
              void run(() => window.api.business.models.upsert({ modelCode: code.trim() }), '型号已新增').then((saved) => {
                if (saved) setCode('')
              })
            }}
          >
            新增型号
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="标准型号与别名" description="停用/合并后的型号保留历史引用，不做物理删除；别名用于识别历史写法并归入标准型号。">
        {models.loading ? (
          <Skeleton className="h-[160px]" />
        ) : models.error ? (
          <div className="py-6 text-[13px] text-slate-400">{models.error}</div>
        ) : models.data.length === 0 ? (
          <EmptyState icon={Layers3} title="还没有标准型号" description="先新增一个标准型号，再扫描业务表里的历史型号写法。" />
        ) : (
          <div className="space-y-2">
            {models.data.map((model) => (
              <div key={model.id} className="rounded-ctl border border-line bg-raised/60 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={model.status === 'active' ? 'ok' : 'muted'}>
                    {model.status === 'active' ? '启用' : model.status === 'merged' ? '已合并' : '已停用'}
                  </Badge>
                  <span className="text-[14px] font-medium text-slate-900">{model.modelCode}</span>
                  <span className="text-[12px] text-slate-500">归一化：{model.normKey}</span>
                  {model.status === 'merged' && model.mergedInto ? (
                    <span className="text-[12px] text-slate-400">已合并到：{modelName(model.mergedInto)}</span>
                  ) : null}
                  {model.aliases.length > 0 ? <span className="text-[12px] text-slate-400">别名：{model.aliases.join('、')}</span> : null}
                </div>
                {model.status === 'active' ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      aria-label={`为 ${model.modelCode} 添加别名`}
                      className="h-8 w-56 rounded-ctl border border-line bg-surface px-2 text-[12px] text-slate-900 outline-none focus:border-accent"
                      placeholder="历史写法 / 拼写别名"
                      value={aliasInputs[model.id] ?? ''}
                      onChange={(event) => setAliasInputs((prev) => ({ ...prev, [model.id]: event.target.value }))}
                    />
                    <Button
                      size="sm"
                      disabled={busy || !(aliasInputs[model.id] ?? '').trim()}
                      onClick={() => {
                        const alias = (aliasInputs[model.id] ?? '').trim()
                        void run(() => window.api.business.models.addAlias(model.id, alias), '别名已添加').then((saved) => {
                          if (saved) setAliasInputs((prev) => ({ ...prev, [model.id]: '' }))
                        })
                      }}
                    >
                      添加别名
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="历史型号治理（只读扫描 → 人工确认）"
        description="扫描用料卡、采购单、产品档案和技术文档中的未关联写法。同归一化键的不同写法只提示，不自动合并；有建议目标的直接确认回填，没有目标的先新建标准型号再回填。"
      >
        {candidates.loading ? (
          <Skeleton className="h-[160px]" />
        ) : candidates.data.length === 0 ? (
          <EmptyState icon={ScanSearch} title="没有待治理的历史写法" description="业务表里的型号文本都已关联到标准型号，或暂时没有型号数据。" />
        ) : (
          <div className="space-y-2">
            {candidates.data.map((group) => {
              const newCode = newCodes[group.normKey] ?? group.rawTexts[0] ?? ''
              return (
                <div key={group.normKey} className="rounded-ctl border border-line bg-raised/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-slate-900">{group.rawTexts.join(' / ')}</span>
                        <Badge tone={group.reason === 'unresolved' ? 'muted' : 'cyan'}>
                          {group.reason === 'unresolved' ? '未建型号' : group.reason === 'alias' ? '可归入已有型号' : '与标准写法一致'}
                        </Badge>
                        <span className="text-[12px] text-slate-500">{group.occurrences} 条未关联</span>
                      </div>
                      <div className="mt-1 text-[12px] text-slate-400">
                        来源：{group.sources.map((source) => `${source.label} ${source.count}`).join('、')}
                      </div>
                      <div className="mt-1 text-[12px] text-slate-500">
                        {group.suggestedModelCode ? `建议目标：${group.suggestedModelCode}` : '无匹配标准型号：可直接新建标准型号并回填，或先在上方新增型号后重新扫描'}
                      </div>
                    </div>
                    {group.suggestedModelId ? (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () =>
                              window.api.business.models.backfill(
                                group.rawTexts.map((rawText) => ({ rawText, modelId: group.suggestedModelId }))
                              ),
                            '已回填型号关联，原文本与审计记录已保留，可按批次回滚'
                          )
                        }
                      >
                        确认回填这组
                      </Button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          aria-label="新标准型号写法"
                          className="h-8 w-44 rounded-ctl border border-line bg-surface px-2 text-[12px] text-slate-900 outline-none focus:border-accent"
                          placeholder="标准型号写法"
                          value={newCode}
                          onChange={(event) => setNewCodes((prev) => ({ ...prev, [group.normKey]: event.target.value }))}
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={busy || !newCode.trim()}
                          onClick={() =>
                            void run(
                              () =>
                                window.api.business.models.backfill(
                                  group.rawTexts.map((rawText) => ({ rawText, createModelCode: newCode.trim() }))
                                ),
                              '已新建标准型号并回填本组，原文本与审计记录已保留'
                            )
                          }
                        >
                          新建标准型号并回填
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SectionCard>

      <SectionCard title="合并型号（预览 → 备份 → 审计 → 可回滚）" description="合并前先展示六张业务表的受影响行数；确认后先自动备份，再写合并批次与审计记录，事务后抽样校验无残留引用。">
        <div className="flex flex-wrap items-center gap-2">
          <select className="input h-8 w-52" value={mergeFrom} onChange={(event) => { setMergeFrom(event.target.value); setMergePreview(null) }} aria-label="被合并型号">
            <option value="">选择要并入的型号</option>
            {activeModels.map((model) => (
              <option key={model.id} value={model.id}>
                {model.modelCode}
              </option>
            ))}
          </select>
          <span className="text-[12px] text-slate-500">并入 →</span>
          <select className="input h-8 w-52" value={mergeTo} onChange={(event) => { setMergeTo(event.target.value); setMergePreview(null) }} aria-label="目标型号">
            <option value="">选择目标型号</option>
            {activeModels.filter((model) => model.id !== mergeFrom).map((model) => (
              <option key={model.id} value={model.id}>
                {model.modelCode}
              </option>
            ))}
          </select>
          <Button
            icon={<GitMerge size={14} />}
            disabled={busy || !mergeFrom || !mergeTo || mergeFrom === mergeTo}
            onClick={() => {
              void (async () => {
                const result = await window.api.business.models.mergePreview(mergeFrom, mergeTo)
                if (!result.ok) {
                  toastError(result.error ?? '无法预览合并影响')
                  return
                }
                setMergePreview(result.data)
                setMergeConfirm(true)
              })()
            }}
          >
            预览影响
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="型号引用审计" description="核对六张业务表的型号关联覆盖率、孤立外键、重复归一化键与别名冲突；项目台账塔型只读扫描，不自动合并回填。">
        {audit.loading ? (
          <Skeleton className="h-[140px]" />
        ) : audit.error || !audit.data ? (
          <div className="py-4 text-[13px] text-slate-400">{audit.error || '暂无审计数据'}</div>
        ) : (
          <div className="space-y-3">
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[760px]">
                <thead>
                  <tr>
                    <th>来源表</th>
                    <th>页面 / 导入入口</th>
                    <th className="w-[90px]">总行数</th>
                    <th className="w-[110px]">缺 model_id</th>
                    <th className="w-[100px]">已合并引用</th>
                    <th className="w-[100px]">无效外键</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.data.sources.map((source) => (
                    <tr key={source.table}>
                      <td>{source.label}</td>
                      <td className="text-[12px] text-slate-500">{source.page} / {source.importEntry}</td>
                      <td className="num">{source.totalRows}</td>
                      <td className="num">{source.missingModelId}</td>
                      <td className="num">{source.mergedRefs}</td>
                      <td className="num">{source.invalidFk}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-slate-500">
              <span>重复归一化键：{audit.data.duplicateNormKeys.length} 组</span>
              <span>别名冲突：{audit.data.aliasConflicts.length} 组</span>
              <span>已合并型号：{audit.data.mergedModels.length} 个</span>
              <span>项目塔型只读候选：tower_type {audit.data.projectsReadOnlyCandidates.towerType} 条 / tower_groups {audit.data.projectsReadOnlyCandidates.towerGroups} 条</span>
            </div>
            {audit.data.duplicateNormKeys.length > 0 || audit.data.aliasConflicts.length > 0 ? (
              <div className="space-y-1 text-[12px] text-amber-600">
                {audit.data.duplicateNormKeys.map((item) => (
                  <div key={`dup-${item.normKey}`}>重复键 {item.normKey}：{item.modelCodes.join('、')}</div>
                ))}
                {audit.data.aliasConflicts.map((item) => (
                  <div key={`alias-${item.normAlias}`}>别名冲突 {item.alias}：{item.modelCodes.join('、')}</div>
                ))}
              </div>
            ) : null}
            <div className="text-[12px] text-slate-400">审计生成时间：{audit.data.generatedAt.replace('T', ' ').slice(0, 19)}</div>
          </div>
        )}
      </SectionCard>

      <SectionCard title="项目台账塔型（只读候选）" description="projects.tower_type / tower_groups 只参与扫描提示，不回填、不自动合并、不修改项目数据。">
        {projectCandidates.loading ? (
          <Skeleton className="h-[80px]" />
        ) : projectCandidates.data.length === 0 ? (
          <div className="py-2 text-[13px] text-slate-400">项目台账暂无塔型文本。</div>
        ) : (
          <div className="space-y-2">
            {projectCandidates.data.map((group) => (
              <div key={`proj-${group.normKey}`} className="flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-raised/60 px-3 py-2 text-[12px]">
                <span className="font-medium text-slate-900">{group.rawTexts.join(' / ')}</span>
                <Badge tone="muted">只读</Badge>
                <span className="text-slate-500">{group.occurrences} 次提及</span>
                <span className="text-slate-400">{group.sources.map((s) => `${s.label} ${s.count}`).join('、')}</span>
                <span className="text-slate-400">{group.suggestedModelCode ? `可能对应：${group.suggestedModelCode}` : '未匹配标准型号'}</span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="合并批次与回滚" description="每次合并生成批次；回滚只恢复当前仍指向目标型号的行和别名，之后被人工改过的不覆盖。">
        {mergeBatches.loading ? (
          <Skeleton className="h-[80px]" />
        ) : mergeBatches.data.length === 0 ? (
          <div className="py-2 text-[13px] text-slate-400">暂无合并记录。</div>
        ) : (
          <div className="space-y-2">
            {mergeBatches.data.map((batch) => (
              <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-raised/60 px-3 py-2 text-[12px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-500">{batch.createdAt.replace('T', ' ').slice(0, 19)}</span>
                  <span className="font-medium text-slate-900">{batch.fromModelCode} → {batch.toModelCode}</span>
                  <span className="text-slate-500">引用 {batch.itemCount} 行 / 别名 {batch.aliasCount} 个</span>
                  {batch.rolledBackAt ? <Badge tone="muted">已回滚</Badge> : <Badge tone="ok">已生效</Badge>}
                </div>
                {batch.rolledBackAt ? (
                  <span className="text-slate-400">{batch.rolledBackAt.replace('T', ' ').slice(0, 16)}</span>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => setMergeRollbackTarget(batch)}>回滚合并</Button>
                )}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="回填批次与回滚" description="每次人工确认回填或映射导入都会生成一个批次；回滚只恢复当前值仍等于该批次新值的行，不覆盖之后的人工修改。">
        {batches.loading ? (
          <Skeleton className="h-[100px]" />
        ) : batches.data.length === 0 ? (
          <EmptyState icon={RotateCcw} title="还没有回填批次" description="确认回填历史型号或导入映射 CSV 后，这里会显示批次记录。" />
        ) : (
          <div className="overflow-auto">
            <table className="data-table w-full min-w-[680px]">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>说明</th>
                  <th className="w-[100px]">回填行数</th>
                  <th className="w-[120px]">状态</th>
                  <th className="w-[100px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {batches.data.map((batch) => (
                  <tr key={batch.id}>
                    <td className="num">{batch.createdAt.replace('T', ' ').slice(0, 19)}</td>
                    <td>{batch.note || '—'}</td>
                    <td className="num">{batch.itemCount}</td>
                    <td>{batch.rolledBackAt ? <Badge tone="muted">已回滚</Badge> : <Badge tone="ok">已生效</Badge>}</td>
                    <td>
                      {batch.rolledBackAt ? (
                        <span className="text-[11px] text-slate-400">{batch.rolledBackAt.replace('T', ' ').slice(0, 16)}</span>
                      ) : (
                        <Button size="sm" disabled={busy} onClick={() => setRollbackTarget(batch)}>
                          回滚批次
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        open={mergeConfirm}
        title="合并型号"
        impact={
          <div className="space-y-2">
            <div>
              将把「{modelName(mergeFrom)}」并入「{modelName(mergeTo)}」，确认前会先自动备份数据库。
            </div>
            {mergePreview ? (
              <>
                <div className="text-[12px] text-slate-600">
                  影响业务行 {mergePreview.totalRows} 行、别名 {mergePreview.aliasCount} 个；项目台账提及（只读，不改）：塔型 {mergePreview.projectMentions.towerType} / 分组 {mergePreview.projectMentions.towerGroups}
                </div>
                <div className="flex flex-wrap gap-1">
                  {mergePreview.impacts.filter((item) => item.count > 0).map((item) => (
                    <Badge key={item.table} tone="cyan">{item.label} {item.count}</Badge>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        }
        confirmLabel="确认合并"
        busy={busy}
        onClose={() => { setMergeConfirm(false); setMergePreview(null) }}
        onConfirm={async () => {
          const saved = await run(() => window.api.business.models.merge(mergeFrom, mergeTo), '型号已合并，批次与审计已记录')
          if (saved) {
            setMergeConfirm(false)
            setMergePreview(null)
            setMergeFrom('')
            setMergeTo('')
          }
        }}
      >
        原型号不会物理删除，会标记为已合并并保留历史；合并后可在“合并批次与回滚”中恢复。
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(mergeRollbackTarget)}
        title="回滚合并批次"
        impact={
          <span>
            将把仍在引用「{mergeRollbackTarget?.toModelCode}」的行和别名恢复回「{mergeRollbackTarget?.fromModelCode}」；之后被人工改过的行跳过。
          </span>
        }
        confirmLabel="确认回滚"
        busy={busy}
        onClose={() => setMergeRollbackTarget(null)}
        onConfirm={async () => {
          if (!mergeRollbackTarget) return
          let restored = 0
          const saved = await run(
            () => window.api.business.models.rollbackMerge(mergeRollbackTarget.id).then((result) => {
              if (result.ok) restored = result.data.restoredRows
              return result
            }),
            '合并批次已回滚'
          )
          if (saved) {
            toastSuccess(`已恢复 ${restored} 行引用`)
            setMergeRollbackTarget(null)
          }
        }}
      >
        只影响该批次合并的记录，不删除型号或业务数据。
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(rollbackTarget)}
        title="回滚回填批次"
        impact={<span>将恢复该批次最多 {rollbackTarget?.itemCount ?? 0} 行记录的旧型号关联；之后被人工改过的行会跳过。</span>}
        confirmLabel="确认回滚"
        busy={busy}
        onClose={() => setRollbackTarget(null)}
        onConfirm={async () => {
          if (!rollbackTarget) return
          let restored = 0
          const saved = await run(
            () => window.api.business.models.rollbackBatch(rollbackTarget.id).then((result) => {
              if (result.ok) restored = result.data.restored
              return result
            }),
            '批次已回滚'
          )
          if (saved) {
            toastSuccess(`已恢复 ${restored} 行`)
            setRollbackTarget(null)
          }
        }}
      >
        回滚只影响这个批次回填过的型号关联，不删除型号或业务记录。
      </ConfirmDialog>
    </PageTemplate>
  )
}