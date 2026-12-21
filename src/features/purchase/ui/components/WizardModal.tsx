import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function WizardModal({ vm }: { vm: PurchasePageContext }) {
  const {
    ai, handleDroppedFiles, onlineAnalysis, pickFromDialog, setCreateOpen, setOnlineAnalysis, setPageDrag,
    setWizardDrag, setWizardOpen, wizardBusy, wizardDrag, wizardOpen,
  } = vm

  return (
      <Modal
        open={wizardOpen}
        title="新建采购订单 · 拖入合同或技术方案"
        width={560}
        onClose={() => {
          if (wizardBusy) return
          setWizardOpen(false)
          setWizardDrag(false)
          setPageDrag(false)
        }}
        footer={
          <button
            type="button"
            className="btn"
            disabled={wizardBusy}
            onClick={() => {
              setWizardOpen(false)
              setWizardDrag(false)
              setPageDrag(false)
            }}
          >
            取消
          </button>
        }
      >
        <div className="space-y-3">
          <div
            className={`flex h-[196px] flex-col items-center justify-center rounded-card border-2 border-dashed px-4 text-center transition-colors ${
              wizardBusy || wizardDrag ? 'border-brand bg-[#f5f9fe]' : 'border-line bg-[#fafbfc]'
            }`}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              event.preventDefault()
              setWizardDrag(true)
            }}
            onDragLeave={() => setWizardDrag(false)}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return
              // 不 stopPropagation 会被整页的拖放再处理一次，同一份文件识别两遍
              event.preventDefault()
              event.stopPropagation()
              setWizardDrag(false)
              setPageDrag(false)
              handleDroppedFiles(Array.from(event.dataTransfer.files ?? []))
            }}
          >
            {wizardBusy ? (
              <>
                <div className="text-[14px] font-medium text-brand">
                  {onlineAnalysis ? '正在联网识别合同…' : '正在读取合同…'}
                </div>
                <div className="mt-1 text-[12px] text-slate-500">
                  {onlineAnalysis
                    ? '本机先抽文字，在线模型只接收文字；一般 5–20 秒'
                    : '文字直接读，扫描件 / 图片走本机 OCR，一般 2–6 秒'}
                </div>
              </>
            ) : (
              <>
                <div className="text-[14px] font-medium text-slate-700">把合同 / 技术方案拖到这里</div>
                <div className="mt-1 text-[12px] text-slate-500">
                  PDF / Word / Excel / 图片；可以多份一起拖，也可以拖文件夹
                </div>
                <button type="button" className="btn mt-3 h-7 px-3 text-[12px]" onClick={() => void pickFromDialog()}>
                  选择文件
                </button>
              </>
            )}
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-[12px] text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={onlineAnalysis}
              disabled={!ai?.enabled || !ai.hasKey || wizardBusy}
              onChange={(event) => setOnlineAnalysis(event.target.checked)}
            />
            <span>
              在线识别（合同 / 技术方案）
              {!ai?.enabled || !ai.hasKey ? (
                <span className="ml-1 text-slate-400">未配置 · 到设置页「联网识别」填接口和 Key</span>
              ) : onlineAnalysis ? (
                <span className="ml-1 text-slate-400">只发文字，不上传原文件；失败自动回退本机规则</span>
              ) : (
                <span className="ml-1 text-slate-400">已关闭，这次按本机规则识别</span>
              )}
            </span>
          </label>
          <p className="text-[11px] leading-5 text-slate-400">
            {onlineAnalysis
              ? '文字在本机抽取后发给在线模型，用来识别型号、台数、客户、合同号、关键条款和风险；扫描件先走本机 OCR。确认后才算清单。'
              : '本机识别（不联网）：xlsx / docx / pdf 直读文字，扫描件和图片走 Windows 自带 OCR；老 .doc、字太小或拍糊了可能读不全。'}
          </p>
          <div className="border-t border-line pt-2 text-[12px] text-slate-500">
            没有合同？
            <button
              type="button"
              className="ml-1 text-brand hover:underline"
              onClick={() => {
                setWizardOpen(false)
                setWizardDrag(false)
                setPageDrag(false)
                setCreateOpen(true)
              }}
            >
              手动填型号建单
            </button>
          </div>
        </div>
      </Modal>
  )
}
