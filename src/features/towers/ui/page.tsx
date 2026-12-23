import MaterialImportModal from '@features/engineering/ui/MaterialImportModal'
import CleanupModal from './components/CleanupModal'
import CopyCardModal from './components/CopyCardModal'
import CreateCardModal from './components/CreateCardModal'
import DuplicateRowModal from './components/DuplicateRowModal'
import RecycleModal from './components/RecycleModal'
import RemoveCardModal from './components/RemoveCardModal'
import RenameCardModal from './components/RenameCardModal'
import TowerCardList from './components/TowerCardList'
import TowerFailedBanner from './components/TowerFailedBanner'
import TowerFilterBar from './components/TowerFilterBar'
import TowerToolbar from './components/TowerToolbar'
import TowerUndoBars from './components/TowerUndoBars'
import { useTowerPage } from './model/useTowerPage'
import { PageTemplate } from '@renderer/components/ui'

export default function TowerCards(): JSX.Element {
  const vm = useTowerPage()

  return (
    <PageTemplate
      variant="list"
      eyebrow="UNIT MATERIALS"
      title="用料卡片"
      description="一个塔型一张卡，只填这套塔单台要用的量；生成采购清单时按台数自动乘。采购清单 Excel 直接拖到卡片上，自动识别成这张卡的单台用料"
    >
      <TowerToolbar vm={vm} />
      <TowerFailedBanner vm={vm} />
      <TowerFilterBar vm={vm} />
      <TowerUndoBars vm={vm} />
      <TowerCardList vm={vm} />

      <CreateCardModal vm={vm} />
      <CopyCardModal vm={vm} />
      <RenameCardModal vm={vm} />
      <RemoveCardModal vm={vm} />
      <RecycleModal vm={vm} />
      <CleanupModal vm={vm} />

      <DuplicateRowModal
        source={vm.copyRow}
        existingSpecs={vm.copyRow ? (vm.rowsOf.get(vm.copyRow.towerModel) ?? []).map((row) => row.spec) : []}
        onClose={() => vm.setCopyRow(null)}
        onAdded={vm.handleAdded}
      />

      <MaterialImportModal
        preview={vm.importPreview?.preview ?? null}
        currentModelCode={vm.importPreview?.card.towerModel ?? ''}
        existingCount={vm.importPreview ? (vm.rowsOf.get(vm.importPreview.card.towerModel) ?? []).length : 0}
        busy={vm.importBusy}
        onCancel={() => vm.setImportPreview(null)}
        onConfirm={(rows, mode) => void vm.confirmCardImport(rows, mode)}
      />
    </PageTemplate>
  )
}