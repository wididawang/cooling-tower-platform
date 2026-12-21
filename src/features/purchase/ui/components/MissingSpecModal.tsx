import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function MissingSpecModal({ vm }: { vm: PurchasePageContext }) {
  const { missingSpecLines, openListPreview, setMissingSpecLines } = vm

  return (
      <Modal
        open={missingSpecLines !== null}
        title="有材料规格没填"
        width={460}
        onClose={() => setMissingSpecLines(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setMissingSpecLines(null)}>
              返回补规格
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setMissingSpecLines(null)
                openListPreview(true)
              }}
            >
              忽略这些行，继续
            </button>
          </>
        }
      >
        {missingSpecLines ? (
          <div className="space-y-2 text-[13px] leading-6 text-slate-600">
            <p>
              第 <b>{missingSpecLines.slice(0, 8).join('、')}</b>
              {missingSpecLines.length > 8 ? ` 等 ${missingSpecLines.length} 行` : ''} 的规格是空的。
            </p>
            <p className="text-slate-500">
              忽略后，这些行不会进入本次采购清单；要保留，请点「返回补规格」填好后再确认。
            </p>
          </div>
        ) : null}
      </Modal>
  )
}
