import EmptyState from '@renderer/components/EmptyState'
import type { PurchasePageContext } from '../usePurchasePage'
import OrderHeader from './OrderHeader'
import OrderMaterials from './OrderMaterials'
import OrderStockUsage from './OrderStockUsage'

export default function OrderDetail({ vm }: { vm: PurchasePageContext }): JSX.Element {
  const { detail } = vm
  return (
    <section className="flex min-w-0 flex-1 flex-col gap-3">
      {!detail ? (
        <div className="tech-panel flex flex-1 items-center justify-center">
          <EmptyState
            title="左侧选一个订单"
            description="新建订单后，用资料库的标准用量生成采购草稿，再按合同核对数量。"
          />
        </div>
      ) : (
        <>
          <OrderHeader vm={vm} />
          <OrderMaterials vm={vm} />
          <OrderStockUsage vm={vm} />
        </>
      )}
    </section>
  )
}