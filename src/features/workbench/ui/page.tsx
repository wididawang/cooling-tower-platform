import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { EngineeringModel, OrderSummary } from '@shared/types'
import { EmptyState, InfoCard, LoadingState, PageContainer, PageTitle, PrimaryButton, SecondaryButton, StatusBadge } from '@renderer/components/v4'

/**
 * 工作台首页：开始新订单 / 需要你处理 / 最近的订单 / 型号资料完整度。
 * 只读复用现有 IPC（orders.list、engineering.models），不新增数据口径。
 * 完整度只表示资料是否齐全，不代表内容已审核。
 */

const STATUS_LABELS: Record<string, string> = { draft: '草稿', confirmed: '已确认', cancelled: '已取消' }

function shortTime(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16)
}

export default function WorkbenchPage(): JSX.Element {
  const navigate = useNavigate()
  const [orders, setOrders] = useState<OrderSummary[]>([])
  const [models, setModels] = useState<EngineeringModel[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    const [ordersRes, modelsRes] = await Promise.all([window.api.orders.list({}), window.api.engineering.models()])
    setLoading(false)
    if (!ordersRes.ok || !modelsRes.ok) {
      setLoadError(!ordersRes.ok ? ordersRes.error : !modelsRes.ok ? modelsRes.error : null)
      return
    }
    setLoadError(null)
    setOrders(ordersRes.data)
    setModels(modelsRes.data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const drafts = orders.filter((order) => order.status === 'draft')
  const blockedDrafts = drafts.filter((order) => order.errorCount > 0)
  const recent = [...orders].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5)
  const modelsWithMaterials = models.filter((model) => model.materialCount > 0)
  const modelsWithoutMaterials = models.filter((model) => model.materialCount === 0)

  return (
    <PageContainer>
      <PageTitle
        title="工作台"
        description="填客户、选型号、生成订单文件夹。先看需要你处理的事，再开始新订单。"
        actions={<PrimaryButton onClick={() => navigate('/selector')}>开始新订单</PrimaryButton>}
      />

      {loadError ? (
        <div className="v4-notice v4-notice-error" role="alert">
          工作台数据加载失败：{loadError}。当前不显示旧数据，请重新加载。
          <button type="button" className="v4-link ml-2" onClick={() => void load()}>
            重新加载
          </button>
        </div>
      ) : loading ? (
        <InfoCard>
          <LoadingState label="正在读取订单与型号资料…" />
        </InfoCard>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <InfoCard title={`需要你处理（${blockedDrafts.length + drafts.length}）`} description="草稿订单与带错误级异常的订单，点开直接处理。">
            {drafts.length === 0 ? (
              <EmptyState title="没有待处理的草稿" description="新订单保存为草稿后会出现在这里。" />
            ) : (
              <ul className="space-y-2">
                {drafts.slice(0, 6).map((order) => (
                  <li key={order.id} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <button type="button" className="v4-link font-medium" onClick={() => navigate(`/orders?open=${encodeURIComponent(order.id)}`)}>
                      {order.customerName} · {order.modelCode || '未选型号'} · {order.towerQty} 台
                    </button>
                    {order.errorCount > 0 ? (
                      <StatusBadge tone="danger">还差 {order.errorCount} 项错误，处理后才能确认</StatusBadge>
                    ) : (
                      <StatusBadge tone="warning">草稿待确认</StatusBadge>
                    )}
                    <span className="text-tertiary">{shortTime(order.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </InfoCard>

          <InfoCard
            title="型号资料完整度"
            description="按型号统计单台用料是否已维护，只表示齐全与否，不代表内容已审核。图纸齐全情况在选型页逐型号核对。"
            actions={
              <SecondaryButton size="sm" onClick={() => navigate('/engineering')}>
                查看型号资料
              </SecondaryButton>
            }
          >
            <div className="flex flex-wrap gap-4 text-[13px] text-secondary">
              <span>
                型号总数 <span className="font-semibold text-primary">{models.length}</span>
              </span>
              <span>
                已有用料 <span className="font-semibold text-primary">{modelsWithMaterials.length}</span>
              </span>
              <span>
                还没用料 <span className={modelsWithoutMaterials.length > 0 ? 'font-semibold text-warning' : 'font-semibold text-primary'}>{modelsWithoutMaterials.length}</span>
              </span>
            </div>
            {modelsWithoutMaterials.length > 0 ? (
              <div className="mt-2 break-words text-[12px] text-tertiary">
                待补用料：{modelsWithoutMaterials.slice(0, 10).map((model) => model.modelCode).join('、')}
                {modelsWithoutMaterials.length > 10 ? ` 等 ${modelsWithoutMaterials.length} 个` : ''}
              </div>
            ) : null}
          </InfoCard>

          <InfoCard title="最近的订单" className="xl:col-span-2" actions={<SecondaryButton size="sm" onClick={() => navigate('/orders')}>全部订单</SecondaryButton>}>
            {recent.length === 0 ? (
              <EmptyState
                title="还没有客户订单"
                description="从「开始新订单」选型号生成采购方案，保存后会出现在这里。"
                action={<PrimaryButton onClick={() => navigate('/selector')}>开始新订单</PrimaryButton>}
              />
            ) : (
              <ul className="space-y-2">
                {recent.map((order) => (
                  <li key={order.id} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <button type="button" className="v4-link font-medium" onClick={() => navigate(`/orders?open=${encodeURIComponent(order.id)}`)}>
                      {order.customerName} · {order.modelCode || '未选型号'} · {order.towerQty} 台
                    </button>
                    <StatusBadge tone={order.status === 'confirmed' ? 'success' : order.status === 'draft' ? 'warning' : 'neutral'}>
                      {STATUS_LABELS[order.status] ?? order.status}
                    </StatusBadge>
                    <span className="text-tertiary">更新 {shortTime(order.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </InfoCard>
        </div>
      )}
    </PageContainer>
  )
}
