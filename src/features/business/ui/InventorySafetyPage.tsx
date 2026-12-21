import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ClipboardCheck, Plus, ShieldAlert } from 'lucide-react'
import type { InventoryReservation, InventorySafetyRow, InventoryStocktake, KitProjectRow, Project } from '@shared/types'
import type { BomKitResult } from '@features/business/types'
import { Badge, Button, EmptyState, PageTemplate, Progress, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import { CrudDialog, SectionCard, optionalText, parseNumber } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

type TabKey = 'safety' | 'reservations' | 'stocktakes' | 'kit'

export default function InventorySafetyPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (['safety', 'reservations', 'stocktakes', 'kit'].includes(searchParams.get('tab') ?? '') ? searchParams.get('tab') : 'safety') as TabKey
  const safety = useApiData<InventorySafetyRow[]>(() => window.api.business.inventory.safetyList(), [])
  const reservations = useApiData<InventoryReservation[]>(() => window.api.business.inventory.reservations(), [])
  const stocktakes = useApiData<InventoryStocktake[]>(() => window.api.business.inventory.stocktakes(), [])
  const kit = useApiData<KitProjectRow[]>(() => window.api.business.inventory.kitProjects(), [])
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  const [safetyDialog, setSafetyDialog] = useState<{ open: boolean; item: InventorySafetyRow | null }>({ open: false, item: null })
  const [reserveOpen, setReserveOpen] = useState(false)
  const [stocktakeOpen, setStocktakeOpen] = useState(false)
  const [bomProjectId, setBomProjectId] = useState('')
  const [bom, setBom] = useState<BomKitResult | null>(null)
  const [bomLoading, setBomLoading] = useState(false)
  const [bomError, setBomError] = useState<string | null>(null)

  const loadBom = async (projectId: string): Promise<void> => {
    if (!projectId) return
    setBomLoading(true)
    setBomError(null)
    try {
      const response = await window.api.business.inventory.bomKit(projectId)
      if (response.ok) {
        setBom(response.data)
      } else {
        setBom(null)
        setBomError(response.error)
      }
    } catch (error) {
      setBom(null)
      setBomError(error instanceof Error ? error.message : '算齐套失败')
    } finally {
      setBomLoading(false)
    }
  }

  const itemOptions = useMemo(
    () => safety.data.map((item) => ({ value: item.itemId, label: `${item.name} ${item.spec}（库存 ${item.qty}${item.unit}）` })),
    [safety.data]
  )
  const projectOptions = useMemo(
    () => [{ value: '', label: '不关联项目' }, ...projects.data.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))],
    [projects.data]
  )
  const lowCount = safety.data.filter((item) => item.lowStock).length

  const reload = (): void => {
    safety.reload()
    reservations.reload()
    stocktakes.reload()
    kit.reload()
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="INVENTORY SAFETY"
        title="库存安全与齐套"
        description="在原有库存表之上增加安全库存量、项目预留、盘点和缺料齐套口径；不改原库存余额计算方式，盘点差异通过原库存调整入口写流水。"
        actions={
          lowCount > 0 ? (
            <Badge tone="danger" icon={ShieldAlert}>
              {lowCount} 项低于安全量
            </Badge>
          ) : (
            <Badge tone="ok">安全库存正常</Badge>
          )
        }
      
    >

      <Tabs<TabKey>
        ariaLabel="库存安全与齐套"
        value={tab}
        onChange={(next) => setSearchParams({ tab: next })}
        items={[
          { value: 'safety', label: '安全库存', count: safety.data.length },
          { value: 'reservations', label: '项目预留', count: reservations.data.length },
          { value: 'stocktakes', label: '盘点记录', count: stocktakes.data.length },
          { value: 'kit', label: '项目齐套', count: kit.data.length }
        ]}
      />

      {tab === 'safety' ? (
        <SectionCard title="安全库存" description="口径：现存量 ≤ 安全量记为现存量低；可用量 = 现存量 − 已生效预留，可用量 ≤ 安全量记为可用量低；在途量来自已关联库存材料的采购跟踪待收数量。不改写库存余额。">
          {safety.loading ? (
            <Skeleton className="h-[160px]" />
          ) : safety.error ? (
            <div className="py-8 text-center text-[13px] text-slate-500">{safety.error}</div>
          ) : safety.data.length === 0 ? (
            <EmptyState icon={ShieldAlert} title="仓库里还没有库存材料" description="请先到「库存材料」页面新增或导入库存，再回来设置安全库存量。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[920px]">
                <thead>
                  <tr>
                    <th>材料 / 规格</th>
                    <th className="w-[100px]">现有库存</th>
                    <th className="w-[90px]">安全量</th>
                    <th className="w-[100px]">已预留</th>
                    <th className="w-[100px]">可用量</th>
                    <th className="w-[90px]">在途</th>
                    <th className="w-[110px]">库位</th>
                    <th className="w-[100px]">状态</th>
                    <th className="w-[120px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {safety.data.map((item) => (
                    <tr key={item.itemId}>
                      <td>
                        <div className="font-medium text-slate-800">{item.name}</div>
                        <div className="text-[11px] text-slate-500">{item.spec || '未填规格'}</div>
                      </td>
                      <td className="num">
                        {item.qty} {item.unit}
                      </td>
                      <td className="num">{item.safetyQty === null ? '未设置' : `${item.safetyQty} ${item.unit}`}</td>
                      <td className="num">{item.reservedQty}</td>
                      <td className="num">{item.availableQty}</td>
                      <td className="num">{item.inTransitQty}</td>
                      <td>{item.location || '—'}</td>
                      <td className="flex flex-wrap gap-1">
                        {item.lowStock ? <Badge tone="danger">现存量低</Badge> : null}
                        {item.availableLow && !item.lowStock ? <Badge tone="warn">可用量低</Badge> : null}
                        {item.safetyQty === null ? <Badge tone="muted">未设置</Badge> : !item.lowStock && !item.availableLow ? <Badge tone="ok">正常</Badge> : null}
                      </td>
                      <td>
                        <Button size="sm" onClick={() => setSafetyDialog({ open: true, item })}>
                          设置安全量
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : null}

      {tab === 'reservations' ? (
        <SectionCard
          title="项目预留"
          description="口径：仅 active 状态的预留计入可用量占用；预留不能超过当前可用量。履约/释放只改预留状态，不自动扣减库存。"
          actions={
            <Button variant="primary" size="sm" icon={<Plus size={13} />} onClick={() => setReserveOpen(true)}>
              新增预留
            </Button>
          }
        >
          {reservations.loading ? (
            <Skeleton className="h-[160px]" />
          ) : reservations.data.length === 0 ? (
            <EmptyState title="还没有项目预留" description="选择库存材料和项目，填写需要预留的数量。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[860px]">
                <thead>
                  <tr>
                    <th>材料 / 规格</th>
                    <th>项目</th>
                    <th className="w-[100px]">预留数量</th>
                    <th className="w-[90px]">状态</th>
                    <th>备注</th>
                    <th className="w-[170px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {reservations.data.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="font-medium text-slate-800">{item.itemName}</div>
                        <div className="text-[11px] text-slate-500">{item.itemSpec}</div>
                      </td>
                      <td>{item.projectCode ? `${item.projectCode} ${item.projectName ?? ''}` : '未关联项目'}</td>
                      <td className="num">
                        {item.qty} {item.unit}
                      </td>
                      <td>
                        <Badge tone={item.status === 'active' ? 'cyan' : item.status === 'fulfilled' ? 'ok' : 'muted'}>
                          {item.status === 'active' ? '生效中' : item.status === 'fulfilled' ? '已履约' : '已释放'}
                        </Badge>
                      </td>
                      <td className="text-slate-500">{item.note || '—'}</td>
                      <td>
                        <div className="flex items-center gap-1">
                          {item.status === 'active' ? (
                            <>
                              <Button
                                size="sm"
                                onClick={() => {
                                  void unwrap(window.api.business.inventory.setReservationStatus(item.id, 'fulfilled'))
                                    .then(() => reload())
                                    .catch((err: unknown) => toastError(err instanceof Error ? err.message : '操作失败'))
                                }}
                              >
                                标记履约
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  void unwrap(window.api.business.inventory.setReservationStatus(item.id, 'released'))
                                    .then(() => reload())
                                    .catch((err: unknown) => toastError(err instanceof Error ? err.message : '操作失败'))
                                }}
                              >
                                释放
                              </Button>
                            </>
                          ) : item.status === 'released' ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                void unwrap(window.api.business.inventory.setReservationStatus(item.id, 'active'))
                                  .then(() => reload())
                                  .catch((err: unknown) => toastError(err instanceof Error ? err.message : '操作失败'))
                              }}
                            >
                              重新生效
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : null}

      {tab === 'stocktakes' ? (
        <SectionCard
          title="库存盘点"
          description="口径：记录系统数量、实盘数量与差异；有差异时通过原库存更新入口写入 adjust 流水并同步现有库存数量，不绕过原库存规则。"
          actions={
            <Button variant="primary" size="sm" icon={<ClipboardCheck size={13} />} onClick={() => setStocktakeOpen(true)}>
              新建盘点
            </Button>
          }
        >
          {stocktakes.loading ? (
            <Skeleton className="h-[160px]" />
          ) : stocktakes.data.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title="还没有盘点记录" description="点击「新建盘点」，选择材料并填入实盘数量，系统自动计算差异。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[820px]">
                <thead>
                  <tr>
                    <th>材料 / 规格</th>
                    <th className="w-[100px]">系统数量</th>
                    <th className="w-[100px]">实盘数量</th>
                    <th className="w-[90px]">差异</th>
                    <th>备注</th>
                    <th className="w-[160px]">盘点时间</th>
                  </tr>
                </thead>
                <tbody>
                  {stocktakes.data.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="font-medium text-slate-800">{item.itemName}</div>
                        <div className="text-[11px] text-slate-500">{item.itemSpec}</div>
                      </td>
                      <td className="num">
                        {item.systemQty} {item.unit}
                      </td>
                      <td className="num">
                        {item.countedQty} {item.unit}
                      </td>
                      <td className="num">
                        <span className={item.diffQty < 0 ? 'text-[#ffb4bc]' : item.diffQty > 0 ? 'text-[#7ee2b8]' : ''}>
                          {item.diffQty > 0 ? '+' : ''}
                          {item.diffQty}
                        </span>
                      </td>
                      <td className="text-slate-500">{item.note || '—'}</td>
                      <td className="num">{formatDateTime(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : null}

      {tab === 'kit' ? (
        <div className="space-y-4">
          <SectionCard
            title="按 BOM 算缺料"
            description="口径：项目塔型 × 台数 × 材料库单台用量得需求；可用量 = 库存 − 其他项目预留 + 本项目预留；需求大于可用量记缺料。材料库里没有该塔型单台用量时会单独列出，不参与计算。"
          >
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select
                className="input h-8 w-[300px]"
                value={bomProjectId}
                onChange={(event) => {
                  setBomProjectId(event.target.value)
                  setBom(null)
                  setBomError(null)
                }}
                aria-label="选择项目"
              >
                <option value="">选择项目</option>
                {projects.data.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} {project.name}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                size="sm"
                loading={bomLoading}
                disabled={!bomProjectId}
                onClick={() => void loadBom(bomProjectId)}
              >
                算齐套
              </Button>
              {bom ? (
                <Badge tone={bom.shortageLines > 0 ? 'danger' : 'ok'}>
                  {bom.shortageLines > 0 ? `${bom.shortageLines} 种缺料` : 'BOM 齐套'}
                </Badge>
              ) : null}
            </div>
            {bomError ? <div className="py-6 text-center text-[13px] text-slate-400">{bomError}</div> : null}
            {bom ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                  <span>塔型：{bom.models.map((item) => `${item.model}×${item.qty}`).join('、')}</span>
                  <span>·</span>
                  <span>材料行：{bom.lineCount}</span>
                  {bom.missingModels.length > 0 ? (
                    <Badge tone="warn">缺单台用量：{bom.missingModels.join('、')}</Badge>
                  ) : null}
                </div>
                {bom.lines.length > 0 ? (
                  <div className="overflow-auto">
                    <table className="data-table w-full min-w-[980px]">
                      <thead>
                        <tr>
                          <th>材料 / 规格</th>
                          <th className="w-[110px]">需求</th>
                          <th className="w-[110px]">库存</th>
                          <th className="w-[110px]">本项目预留</th>
                          <th className="w-[110px]">他项预留</th>
                          <th className="w-[110px]">可用</th>
                          <th className="w-[100px]">缺口</th>
                          <th>需求来源</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bom.lines.map((line) => (
                          <tr key={`${line.name}:${line.spec}:${line.unit}`}>
                            <td>
                              <div className="font-medium text-slate-800">{line.name}</div>
                              <div className="text-[11px] text-slate-500">{line.spec || '未填规格'}</div>
                            </td>
                            <td className="num">
                              {line.required} {line.unit}
                            </td>
                            <td className="num">{line.stock}</td>
                            <td className="num">{line.reservedOwn}</td>
                            <td className="num">{line.reservedOthers}</td>
                            <td className="num">{line.available}</td>
                            <td className="num">
                              {line.shortage > 0 ? <span className="text-[#ffb4bc]">{line.shortage}</span> : '—'}
                            </td>
                            <td className="text-[11px] text-slate-500">{line.requiredDetail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState title="这个项目没有可算的用料" description="检查项目塔型和材料库单台用量。" />
                )}
              </div>
            ) : null}
          </SectionCard>

          <SectionCard
            title="预留覆盖率"
            description="口径：只按项目 active 预留统计，预留涉及的物料种数中，库存小于该项目该物料有效预留合计的记为缺料；齐套率 =（预留种数 − 缺料种数）/ 预留种数。这是预留口径，上面才是按 BOM 算的缺料。"
          >
            {kit.loading ? (
              <Skeleton className="h-[160px]" />
            ) : kit.data.length === 0 ? (
              <EmptyState title="还没有带项目的预留" description="先在「项目预留」中选择项目并预留物料，这里会自动汇总齐套情况。" />
            ) : (
              <div className="overflow-auto">
                <table className="data-table w-full min-w-[720px]">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th className="w-[130px]">预留物料种数</th>
                      <th className="w-[110px]">缺料种数</th>
                      <th className="w-[220px]">齐套率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {kit.data.map((row) => {
                      const rate = row.reservedCount > 0 ? Math.round(((row.reservedCount - row.shortageCount) / row.reservedCount) * 100) : 0
                      return (
                        <tr key={row.projectId}>
                          <td className="font-medium text-slate-800">
                            {row.projectCode ? `${row.projectCode} ${row.projectName ?? ''}` : row.projectName || row.projectId}
                          </td>
                          <td className="num">{row.reservedCount}</td>
                          <td className="num">
                            {row.shortageCount > 0 ? <span className="text-[#ffb4bc]">{row.shortageCount}</span> : 0}
                          </td>
                          <td>
                            <Progress value={rate} tone={row.shortageCount > 0 ? 'warn' : 'ok'} showValue />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      ) : null}

      <CrudDialog
        open={safetyDialog.open}
        title="设置安全库存"
        initial={{ safetyQty: safetyDialog.item?.safetyQty === null || safetyDialog.item?.safetyQty === undefined ? '' : String(safetyDialog.item.safetyQty), location: safetyDialog.item?.location ?? '' }}
        fields={[
          { name: 'safetyQty', label: `安全库存量（${safetyDialog.item?.name ?? ''} ${safetyDialog.item?.spec ?? ''}）`, type: 'number', required: true },
          { name: 'location', label: '库位', placeholder: '如 A-01（可留空）' }
        ]}
        onClose={() => setSafetyDialog({ open: false, item: null })}
        onSubmit={async (values) => {
          if (!safetyDialog.item) return
          await unwrap(
            window.api.business.inventory.setSafety({
              itemId: safetyDialog.item.itemId,
              safetyQty: parseNumber(values.safetyQty),
              location: optionalText(values.location)
            })
          )
          toastSuccess('安全库存已保存')
          reload()
        }}
      />

      <CrudDialog
        open={reserveOpen}
        title="新增项目预留"
        initial={{ itemId: '', projectId: '', qty: '', note: '' }}
        fields={[
          { name: 'itemId', label: '库存材料', type: 'select', required: true, wide: true, options: [{ value: '', label: '请选择材料' }, ...itemOptions] },
          { name: 'projectId', label: '关联项目', type: 'select', options: projectOptions },
          { name: 'qty', label: '预留数量', type: 'number', required: true },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setReserveOpen(false)}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.inventory.reserve({
              itemId: values.itemId,
              projectId: optionalText(values.projectId),
              qty: parseNumber(values.qty),
              note: optionalText(values.note)
            })
          )
          toastSuccess('预留已创建')
          reload()
        }}
      />

      <CrudDialog
        open={stocktakeOpen}
        title="新建库存盘点"
        initial={{ itemId: '', countedQty: '', note: '' }}
        fields={[
          { name: 'itemId', label: '库存材料', type: 'select', required: true, wide: true, options: [{ value: '', label: '请选择材料' }, ...itemOptions] },
          { name: 'countedQty', label: '实盘数量', type: 'number', required: true, wide: true, hint: '保存后如与系统数量不同，会写入一条原库存调整流水并更新库存数量。' },
          { name: 'note', label: '盘点备注', type: 'textarea' }
        ]}
        onClose={() => setStocktakeOpen(false)}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.inventory.stocktake({
              itemId: values.itemId,
              countedQty: parseNumber(values.countedQty),
              note: optionalText(values.note)
            })
          )
          toastSuccess('盘点已记录')
          reload()
        }}
      />
    </PageTemplate>
  )
}
