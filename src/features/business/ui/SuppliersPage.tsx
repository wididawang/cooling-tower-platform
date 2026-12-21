import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { History, Plus, Trash2, Truck, Users } from 'lucide-react'
import Modal from '@renderer/components/Modal'
import type { InventoryItem, PurchaseOrder, PurchaseReceiptRecord, PurchaseTracking, Supplier, SupplierQuote } from '@shared/types'
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, PageTemplate, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { CrudDialog, SectionCard, optionalText, parseNumber, parseOptionalNumber } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

type TabKey = 'suppliers' | 'quotes' | 'tracking'
const TRACKING_LABEL: Record<string, string> = { pending: '待交付', partial: '部分到货', received: '已到货', delayed: '已延期', cancelled: '已取消' }
const TRACKING_TONE: Record<string, 'muted' | 'cyan' | 'ok' | 'warn' | 'danger'> = {
  pending: 'muted',
  partial: 'cyan',
  received: 'ok',
  delayed: 'danger',
  cancelled: 'muted'
}

export default function SuppliersPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (['suppliers', 'quotes', 'tracking'].includes(searchParams.get('tab') ?? '') ? searchParams.get('tab') : 'suppliers') as TabKey
  const suppliers = useApiData<Supplier[]>(() => window.api.business.suppliers.list(), [])
  const quotes = useApiData<SupplierQuote[]>(() => window.api.business.suppliers.quotes(), [])
  const trackings = useApiData<PurchaseTracking[]>(() => window.api.business.purchaseTracking.list(), [])
  const inventory = useApiData<InventoryItem[]>(() => window.api.inventory.list(), [])
  const purchaseOrders = useApiData<PurchaseOrder[]>(() => window.api.purchase.list(), [])
  const [supplierDialog, setSupplierDialog] = useState<{ open: boolean; item: Supplier | null }>({ open: false, item: null })
  const [quoteDialog, setQuoteDialog] = useState<{ open: boolean; item: SupplierQuote | null }>({ open: false, item: null })
  const [trackingDialog, setTrackingDialog] = useState<{ open: boolean; item: PurchaseTracking | null }>({ open: false, item: null })
  const [receiveTarget, setReceiveTarget] = useState<PurchaseTracking | null>(null)
  const [removeTarget, setRemoveTarget] = useState<{ kind: TabKey; id: string; title: string } | null>(null)
  const [receiptTarget, setReceiptTarget] = useState<PurchaseTracking | null>(null)
  const [reverseTarget, setReverseTarget] = useState<PurchaseReceiptRecord | null>(null)
  const [reversing, setReversing] = useState(false)
  const [syncOrderId, setSyncOrderId] = useState('')
  const receipts = useApiData<PurchaseReceiptRecord[]>(
    () => (receiptTarget ? window.api.business.purchaseReceiving.receipts(receiptTarget.id) : Promise.resolve({ ok: true as const, data: [] })),
    [],
    [receiptTarget?.id]
  )

  const supplierOptions = useMemo(
    () => [{ value: '', label: '不指定供应商' }, ...suppliers.data.map((s) => ({ value: s.id, label: s.name }))],
    [suppliers.data]
  )

  const saveSupplier = async (values: Record<string, string>): Promise<void> => {
    await unwrap(
      window.api.business.suppliers.save({
        id: supplierDialog.item?.id,
        name: values.name,
        contact: optionalText(values.contact),
        phone: optionalText(values.phone),
        note: optionalText(values.note)
      })
    )
    toastSuccess('供应商已保存')
    suppliers.reload()
  }

  const saveQuote = async (values: Record<string, string>): Promise<void> => {
    if (!values.supplierId) throw new Error('请选择供应商')
    await unwrap(
      window.api.business.suppliers.saveQuote({
        id: quoteDialog.item?.id,
        supplierId: values.supplierId,
        materialName: values.materialName,
        spec: optionalText(values.spec),
        qty: parseOptionalNumber(values.qty) ?? 0,
        unit: optionalText(values.unit),
        unitPrice: parseOptionalNumber(values.unitPrice),
        leadDays: parseOptionalNumber(values.leadDays),
        validUntil: optionalText(values.validUntil),
        note: optionalText(values.note)
      })
    )
    toastSuccess('报价已保存')
    quotes.reload()
  }

  const saveTracking = async (values: Record<string, string>): Promise<void> => {
    await unwrap(
      window.api.business.purchaseTracking.save({
        id: trackingDialog.item?.id,
        supplierId: optionalText(values.supplierId),
        poNo: optionalText(values.poNo),
        materialName: values.materialName,
        spec: optionalText(values.spec),
        orderedQty: parseNumber(values.orderedQty, 0),
        receivedQty: parseNumber(values.receivedQty, 0),
        unit: optionalText(values.unit),
        unitPrice: parseOptionalNumber(values.unitPrice),
        expectedDate: optionalText(values.expectedDate),
        status: values.status || undefined,
        note: optionalText(values.note)
      })
    )
    toastSuccess('采购跟踪已保存')
    trackings.reload()
  }

  const doRemove = async (): Promise<void> => {
    if (!removeTarget) return
    try {
      if (removeTarget.kind === 'suppliers') await unwrap(window.api.business.suppliers.remove(removeTarget.id))
      else if (removeTarget.kind === 'quotes') await unwrap(window.api.business.suppliers.removeQuote(removeTarget.id))
      else await unwrap(window.api.business.purchaseTracking.remove(removeTarget.id))
      toastSuccess('已归档，可在「归档记录」里恢复')
      setRemoveTarget(null)
      suppliers.reload()
      quotes.reload()
      trackings.reload()
    } catch (err) {
      toastError(err instanceof Error ? err.message : '删除失败')
    }
  }

  return (
<PageTemplate
      variant="list"
        eyebrow="SUPPLY CHAIN"
        title="供应商与采购跟踪"
        description="维护供应商档案、按物料记录报价与交期、跟踪采购单从订购到到货。可从已确认采购单明细生成跟踪；到货确认时可选填库存材料同步入库，不选则只更新采购跟踪、不改库存余额。"
        actions={
          <Button
            variant="primary"
            icon={<Plus size={14} />}
            onClick={() => {
              if (tab === 'suppliers') setSupplierDialog({ open: true, item: null })
              else if (tab === 'quotes') setQuoteDialog({ open: true, item: null })
              else setTrackingDialog({ open: true, item: null })
            }}
          >
            {tab === 'suppliers' ? '新增供应商' : tab === 'quotes' ? '新增报价' : '新增采购跟踪'}
          </Button>
        }
      
    >

      <Tabs<TabKey>
        ariaLabel="供应商与采购"
        value={tab}
        onChange={(next) => setSearchParams({ tab: next })}
        items={[
          { value: 'suppliers', label: '供应商档案', count: suppliers.data.length },
          { value: 'quotes', label: '报价对比', count: quotes.data.length },
          { value: 'tracking', label: '采购跟踪', count: trackings.data.length }
        ]}
      />

      {tab === 'suppliers' ? (
        <SectionCard title="供应商档案" description="口径：suppliers 表；同名供应商会被拒绝。删除供应商时保留历史采购跟踪，但会解除供应商关联。">
          {suppliers.loading ? (
            <Skeleton className="h-[140px]" />
          ) : suppliers.error ? (
            <div className="py-8 text-center text-[13px] text-slate-500">{suppliers.error}</div>
          ) : suppliers.data.length === 0 ? (
            <EmptyState icon={Users} title="还没有供应商" description="点击「新增供应商」录入名称、联系人、电话与备注。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[680px]">
                <thead>
                  <tr>
                    <th>供应商</th>
                    <th>联系人</th>
                    <th>电话</th>
                    <th>备注</th>
                    <th className="w-[110px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.data.map((item) => (
                    <tr key={item.id}>
                      <td className="font-medium text-slate-800">{item.name}</td>
                      <td>{item.contact || '—'}</td>
                      <td>{item.phone || '—'}</td>
                      <td className="text-slate-500">{item.note || '—'}</td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button size="sm" onClick={() => setSupplierDialog({ open: true, item })}>
                            编辑
                          </Button>
                          <IconButton
                            icon={Trash2}
                            label="删除供应商"
                            variant="danger"
                            size="sm"
                            onClick={() => setRemoveTarget({ kind: 'suppliers', id: item.id, title: item.name })}
                          />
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

      {tab === 'quotes' ? (
        <SectionCard
          title="报价对比"
          description="口径：仅在同一物料/规格下比较单价与交期；数量或单价任一空缺时总价显示「—」，不补 0、不做跨口径价格排名。"
        >
          {quotes.loading ? (
            <Skeleton className="h-[140px]" />
          ) : quotes.error ? (
            <div className="py-8 text-center text-[13px] text-slate-500">{quotes.error}</div>
          ) : quotes.data.length === 0 ? (
            <EmptyState title="还没有报价" description="先在「供应商档案」建供应商，再录入对应物料报价。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[940px]">
                <thead>
                  <tr>
                    <th>物料 / 规格</th>
                    <th>供应商</th>
                    <th className="w-[90px]">数量</th>
                    <th className="w-[100px]">单价</th>
                    <th className="w-[100px]">总价</th>
                    <th className="w-[86px]">交期</th>
                    <th className="w-[110px]">有效期</th>
                    <th className="w-[90px]">选用</th>
                    <th className="w-[130px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {quotes.data.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="font-medium text-slate-800">{item.materialName}</div>
                        <div className="text-[11px] text-slate-500">{item.spec || '未填规格'}</div>
                      </td>
                      <td>{item.supplierName}</td>
                      <td className="num">
                        {item.qty} {item.unit || ''}
                      </td>
                      <td className="num">{item.unitPrice === null ? '—' : `¥${item.unitPrice}`}</td>
                      <td className="num">{item.totalPrice === null ? '—' : `¥${item.totalPrice}`}</td>
                      <td className="num">{item.leadDays === null ? '—' : `${item.leadDays} 天`}</td>
                      <td className="num">{item.validUntil || '—'}</td>
                      <td>{item.isSelected ? <Badge tone="ok">已选用</Badge> : <Badge tone="muted">未选用</Badge>}</td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            onClick={() => {
                              void unwrap(window.api.business.suppliers.selectQuote(item.id, !item.isSelected))
                                .then(() => quotes.reload())
                                .catch((err: unknown) => toastError(err instanceof Error ? err.message : '操作失败'))
                            }}
                          >
                            {item.isSelected ? '取消选用' : '选用'}
                          </Button>
                          <IconButton icon={Trash2} label="删除报价" variant="danger" size="sm" onClick={() => setRemoveTarget({ kind: 'quotes', id: item.id, title: `${item.supplierName} ${item.materialName}` })} />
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

      {tab === 'tracking' ? (
        <SectionCard
          title="采购跟踪"
          description="口径：purchase_trackings 表；到货累计不能超过订购数量，全部到货自动标记已到货；确认到货时可明确选择库存材料并同步入库，未选择库存材料则只更新跟踪。收货入库同一来源只能记一次。"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <select className="input h-8 w-[190px]" value={syncOrderId} onChange={(event) => setSyncOrderId(event.target.value)} aria-label="选择要同步的已确认采购单">
                <option value="">全部已确认采购单</option>
                {purchaseOrders.data.filter((order) => order.status === 'confirmed').map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.code} · {order.model}
                  </option>
                ))}
              </select>
            <Button
              size="sm"
              icon={<Truck size={14} />}
              onClick={async () => {
                const confirmed = purchaseOrders.data.filter((order) => order.status === 'confirmed' && (!syncOrderId || order.id === syncOrderId))
                if (confirmed.length === 0) {
                  toastError('没有已确认的采购单，请先在采购清单里确认订单')
                  return
                }
                try {
                  let created = 0
                  let existing = 0
                  for (const order of confirmed) {
                    const result = await unwrap(window.api.business.purchaseReceiving.fromOrder(order.id))
                    created += result.created
                    existing += result.existing
                  }
                  toastSuccess(created > 0 ? `已从采购单生成 ${created} 条跟踪（${existing} 条已存在）` : '采购单明细都已生成跟踪')
                  trackings.reload()
                } catch (error) {
                  toastError(error instanceof Error ? error.message : '生成采购跟踪失败')
                }
              }}
            >
              {syncOrderId ? '同步所选采购单' : '同步已确认采购单'}
            </Button>
            </div>
          }
        >
          {trackings.loading ? (
            <Skeleton className="h-[140px]" />
          ) : trackings.error ? (
            <div className="py-8 text-center text-[13px] text-slate-500">{trackings.error}</div>
          ) : trackings.data.length === 0 ? (
            <EmptyState icon={Truck} title="还没有采购跟踪" description="新增采购跟踪记录，填写物料、订购数量、供应商与预计到货日期。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[1000px]">
                <thead>
                  <tr>
                    <th>单号 / 物料</th>
                    <th>供应商</th>
                    <th className="w-[110px]">订购 / 已到</th>
                    <th className="w-[110px]">预计到货</th>
                    <th className="w-[100px]">状态</th>
                    <th className="w-[260px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {trackings.data.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="font-medium text-slate-800">{item.materialName}</div>
                        <div className="text-[11px] text-slate-500">
                          {item.poNo || '未填单号'} · {item.spec || '未填规格'}
                        </div>
                      </td>
                      <td>{item.supplierName || '—'}</td>
                      <td className="num">
                        {item.receivedQty} / {item.orderedQty} {item.unit || ''}
                      </td>
                      <td className="num">{item.expectedDate || '—'}</td>
                      <td>
                        <Badge tone={TRACKING_TONE[item.status]}>{TRACKING_LABEL[item.status]}</Badge>
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button size="sm" disabled={item.status === 'received' || item.status === 'cancelled'} onClick={() => setReceiveTarget(item)}>
                            到货确认
                          </Button>
                          <Button size="sm" icon={<History size={13} />} onClick={() => setReceiptTarget(item)}>
                            收货记录
                          </Button>
                          <Button size="sm" onClick={() => setTrackingDialog({ open: true, item })}>
                            编辑
                          </Button>
                          <IconButton icon={Trash2} label="删除采购跟踪" variant="danger" size="sm" onClick={() => setRemoveTarget({ kind: 'tracking', id: item.id, title: item.materialName })} />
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

      <CrudDialog
        open={supplierDialog.open}
        title={supplierDialog.item ? '编辑供应商' : '新增供应商'}
        initial={{ name: supplierDialog.item?.name ?? '', contact: supplierDialog.item?.contact ?? '', phone: supplierDialog.item?.phone ?? '', note: supplierDialog.item?.note ?? '' }}
        fields={[
          { name: 'name', label: '供应商名称', required: true, wide: true },
          { name: 'contact', label: '联系人' },
          { name: 'phone', label: '联系电话' },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setSupplierDialog({ open: false, item: null })}
        onSubmit={saveSupplier}
      />

      <CrudDialog
        open={quoteDialog.open}
        title={quoteDialog.item ? '编辑报价' : '新增报价'}
        initial={{
          supplierId: quoteDialog.item?.supplierId ?? '',
          materialName: quoteDialog.item?.materialName ?? '',
          spec: quoteDialog.item?.spec ?? '',
          qty: quoteDialog.item ? String(quoteDialog.item.qty) : '',
          unit: quoteDialog.item?.unit ?? '',
          unitPrice: quoteDialog.item?.unitPrice === null || quoteDialog.item?.unitPrice === undefined ? '' : String(quoteDialog.item.unitPrice),
          leadDays: quoteDialog.item?.leadDays === null || quoteDialog.item?.leadDays === undefined ? '' : String(quoteDialog.item.leadDays),
          validUntil: quoteDialog.item?.validUntil ?? '',
          note: quoteDialog.item?.note ?? ''
        }}
        fields={[
          { name: 'supplierId', label: '供应商', type: 'select', required: true, options: [{ value: '', label: '请选择供应商' }, ...suppliers.data.map((s) => ({ value: s.id, label: s.name }))] },
          { name: 'materialName', label: '物料名称', required: true },
          { name: 'spec', label: '规格' },
          { name: 'qty', label: '数量', type: 'number' },
          { name: 'unit', label: '单位' },
          { name: 'unitPrice', label: '单价（元，可留空）', type: 'number' },
          { name: 'leadDays', label: '交期（天，可留空）', type: 'number' },
          { name: 'validUntil', label: '报价有效期', type: 'date' },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setQuoteDialog({ open: false, item: null })}
        onSubmit={saveQuote}
      />

      <CrudDialog
        open={trackingDialog.open}
        title={trackingDialog.item ? '编辑采购跟踪' : '新增采购跟踪'}
        initial={{
          supplierId: trackingDialog.item?.supplierId ?? '',
          poNo: trackingDialog.item?.poNo ?? '',
          materialName: trackingDialog.item?.materialName ?? '',
          spec: trackingDialog.item?.spec ?? '',
          orderedQty: trackingDialog.item ? String(trackingDialog.item.orderedQty) : '',
          receivedQty: trackingDialog.item ? String(trackingDialog.item.receivedQty) : '0',
          unit: trackingDialog.item?.unit ?? '',
          unitPrice: trackingDialog.item?.unitPrice === null || trackingDialog.item?.unitPrice === undefined ? '' : String(trackingDialog.item.unitPrice),
          expectedDate: trackingDialog.item?.expectedDate ?? '',
          status: trackingDialog.item?.status ?? 'pending',
          note: trackingDialog.item?.note ?? ''
        }}
        fields={[
          { name: 'supplierId', label: '供应商', type: 'select', options: supplierOptions },
          { name: 'poNo', label: '采购单号' },
          { name: 'materialName', label: '物料名称', required: true },
          { name: 'spec', label: '规格' },
          { name: 'orderedQty', label: '订购数量', type: 'number', required: true },
          { name: 'receivedQty', label: '已到货数量', type: 'number' },
          { name: 'unit', label: '单位' },
          { name: 'unitPrice', label: '单价（可留空）', type: 'number' },
          { name: 'expectedDate', label: '预计到货日期', type: 'date' },
          {
            name: 'status',
            label: '状态（到货确认会自动更新）',
            type: 'select',
            options: Object.entries(TRACKING_LABEL).map(([value, label]) => ({ value, label }))
          },
          { name: 'note', label: '备注', type: 'textarea' }
        ]}
        onClose={() => setTrackingDialog({ open: false, item: null })}
        onSubmit={saveTracking}
      />

      <CrudDialog
        open={Boolean(receiveTarget)}
        title="确认到货"
        initial={{
          qty: receiveTarget ? String(Math.max(receiveTarget.orderedQty - receiveTarget.receivedQty, 0)) : '',
          inventoryItemId: ''
        }}
        fields={[
          {
            name: 'qty',
            label: `本次到货数量（${receiveTarget?.materialName ?? ''}，待收 ${receiveTarget ? receiveTarget.orderedQty - receiveTarget.receivedQty : 0}）`,
            type: 'number',
            required: true,
            wide: true,
            hint: '到货累计不能超过待收数量。'
          },
          {
            name: 'inventoryItemId',
            label: '同步入库到库存材料（可选，不选则只更新采购跟踪）',
            type: 'select',
            wide: true,
            options: [
              { value: '', label: '不入库，仅确认到货数量' },
              ...inventory.data.map((item) => ({ value: item.id, label: `${item.name}${item.spec ? ` · ${item.spec}` : ''}（现存 ${item.qty}${item.unit}）` }))
            ],
            hint: '选择后会在同一事务内写收货记录、库存入库流水并累加库存；不会按名称自动猜测库存材料。'
          }
        ]}
        onClose={() => setReceiveTarget(null)}
        onSubmit={async (values) => {
          if (!receiveTarget) return
          const qty = parseNumber(values.qty, 0)
          if (values.inventoryItemId) {
            await unwrap(window.api.business.purchaseReceiving.receiveToInventory({ trackingId: receiveTarget.id, qty, inventoryItemId: values.inventoryItemId }))
            toastSuccess('到货已确认并完成库存入库')
            inventory.reload()
          } else {
            await unwrap(window.api.business.purchaseTracking.receive(receiveTarget.id, qty))
            toastSuccess('到货已确认')
          }
          trackings.reload()
        }}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="归档记录"
        impact={<span>将归档「{removeTarget?.title}」。</span>}
        confirmLabel="归档"
        onClose={() => setRemoveTarget(null)}
        onConfirm={doRemove}
      >
        归档后不会物理删除，历史记录保留；可在「归档记录」页面随时恢复。
      </ConfirmDialog>

      <Modal
        open={Boolean(receiptTarget)}
        title={`收货记录 · ${receiptTarget?.materialName ?? ''}`}
        width={860}
        onClose={() => setReceiptTarget(null)}
      >
        <div className="space-y-3">
          {receipts.loading ? (
            <Skeleton className="h-[120px]" />
          ) : receipts.error ? (
            <div className="py-6 text-center text-[13px] text-slate-500">{receipts.error}</div>
          ) : receipts.data.length === 0 ? (
            <EmptyState icon={History} title="还没有收货记录" description="确认到货并选择库存材料入库后，会在这里留下可追溯的收货记录。" />
          ) : (
            <div className="overflow-auto">
              <table className="data-table w-full min-w-[720px]">
                <thead>
                  <tr>
                    <th>收货单号</th>
                    <th>入库材料</th>
                    <th className="w-[100px]">数量</th>
                    <th className="w-[150px]">收货时间</th>
                    <th className="w-[90px]">状态</th>
                    <th className="w-[100px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.data.map((receipt) => (
                    <tr key={receipt.id}>
                      <td className="font-medium text-slate-800">{receipt.receiptNo}</td>
                      <td>{receipt.inventoryItemName || '—'}</td>
                      <td className="num">{receipt.qty}</td>
                      <td className="num">{receipt.receivedAt.replace('T', ' ').slice(0, 19)}</td>
                      <td>
                        {receipt.status === 'reversed' ? <Badge tone="muted">已冲销</Badge> : <Badge tone="ok">已入库</Badge>}
                      </td>
                      <td>
                        {receipt.status === 'posted' ? (
                          <Button size="sm" variant="danger" onClick={() => setReverseTarget(receipt)}>
                            冲销
                          </Button>
                        ) : (
                          <span className="text-[11px] text-slate-400">{receipt.reversalReason || '已回减库存'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="text-[11.5px] leading-5 text-slate-500">
            冲销不会删除原收货记录：系统追加一笔负向库存流水、回减库存数量和跟踪累计到货量。库存已被领用导致余额不足时，需要先做库存调整补足再冲销。
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(reverseTarget)}
        title="冲销收货入库"
        impact={<span>将冲销收货单「{reverseTarget?.receiptNo}」，回减 {reverseTarget?.qty} 库存并回退采购跟踪到货数量。</span>}
        confirmLabel="确认冲销"
        onClose={() => { if (!reversing) setReverseTarget(null) }}
        onConfirm={async () => {
          if (!reverseTarget || reversing) return
          setReversing(true)
          try {
            await unwrap(window.api.business.purchaseReceiving.reverse({ receiptId: reverseTarget.id, reason: '人工冲销' }))
            toastSuccess('已冲销，库存与采购跟踪已回退')
            setReverseTarget(null)
            receipts.reload()
            trackings.reload()
            inventory.reload()
          } finally {
            setReversing(false)
          }
        }}
      >
        原收货记录会保留并标记为已冲销，便于后续核对。
      </ConfirmDialog>
    </PageTemplate>
  )
}