import MultiTowerConfirm from '@features/purchase/ui/MultiTowerConfirm'
import AddGroupModal from './components/AddGroupModal'
import AddItemModal from './components/AddItemModal'
import CadDialogModal from './components/CadDialogModal'
import ConfirmAnalysisModal from './components/ConfirmAnalysisModal'
import CreateOrderModal from './components/CreateOrderModal'
import DeletedModal from './components/DeletedModal'
import DeleteOrderModal from './components/DeleteOrderModal'
import MissingSpecModal from './components/MissingSpecModal'
import OrderDetail from './components/OrderDetail'
import OrderSidebar from './components/OrderSidebar'
import PreviewModal from './components/PreviewModal'
import RemoveGroupModal from './components/RemoveGroupModal'
import StockDialogModal from './components/StockDialogModal'
import StockReturnModal from './components/StockReturnModal'
import WizardModal from './components/WizardModal'
import { PageTemplate } from '@renderer/components/ui'
import { usePurchasePage } from './usePurchasePage'

export default function Purchase(): JSX.Element {
  const vm = usePurchasePage()
  const { pageDrag, wizardOpen, setPageDrag, handleDroppedFiles, analysis, analysisForm, projects, setAnalysis } = vm

  return (
    <PageTemplate
      variant="workflow"
      fill
      eyebrow="PURCHASE & CONTRACTS"
      title="采购订单"
      description="拖入合同 / 方案自动识别，按塔型生成采购草稿并逐项核对数量；所有修改记录留痕"
    >
      <div
        className="relative flex min-h-0 flex-1 gap-3"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setPageDrag(true)
        }}
        onDragLeave={(event) => {
          // 拖进子元素也会触发 dragleave，只有真正离开整页才收提示
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          setPageDrag(false)
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setPageDrag(false)
          handleDroppedFiles(Array.from(event.dataTransfer.files ?? []))
        }}
      >
        {pageDrag && !wizardOpen ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-card border-2 border-dashed border-brand bg-app-bg/90">
            <div className="text-center">
              <div className="text-[15px] font-medium text-brand">松手就识别合同 / 技术方案</div>
              <div className="mt-1 text-[12px] text-secondary">
                PDF / Word / Excel / 图片都行，多份一起拖、拖文件夹也可以
              </div>
            </div>
          </div>
        ) : null}
        <OrderSidebar vm={vm} />
        <OrderDetail vm={vm} />
      <ConfirmAnalysisModal vm={vm} />
      <MissingSpecModal vm={vm} />
      {analysis && (analysis.towers?.length ?? 0) >= 2 ? (
        <MultiTowerConfirm
          analysis={analysis}
          projects={projects}
          initialCustomer={analysisForm.customer}
          initialProjectId={analysisForm.projectId}
          onClose={() => setAnalysis(null)}
        />
      ) : null}
      <PreviewModal vm={vm} />
      <StockDialogModal vm={vm} />
      <CadDialogModal vm={vm} />
      <WizardModal vm={vm} />
      <CreateOrderModal vm={vm} />
      <AddItemModal vm={vm} />
      <StockReturnModal vm={vm} />
      <DeleteOrderModal vm={vm} />
      <AddGroupModal vm={vm} />
      <RemoveGroupModal vm={vm} />
      <DeletedModal vm={vm} />
      </div>
    </PageTemplate>
  )
}