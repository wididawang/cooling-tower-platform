import Modal from '@renderer/components/Modal'
import { formatBytes, formatDateTime } from '@renderer/utils/format'

import type { PurchasePageContext } from '../usePurchasePage'

export default function CadDialogModal({ vm }: { vm: PurchasePageContext }) {
  const {
    analysis, cadDialog, cadDragActive, cadImporting, cadLoading, handleCadDrop, pickMoreCad, preview, saveWithCad,
    savingPreview, setCadDialog, setCadDragActive,
  } = vm

  return (
      <Modal
        open={cadDialog !== null}
        title="选择 CAD 图纸 · 和清单一起保存"
        width={820}
        onClose={() => {
          if (savingPreview || cadImporting) return
          // 关窗等于这次先不保存，回到清单确认窗
          setCadDialog(null)
        }}
        footer={
          <>
            <button
              type="button"
              className="btn"
              disabled={savingPreview || cadImporting}
              onClick={() => setCadDialog(null)}
            >
              取消，本次不保存
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview || cadLoading || cadImporting}
              onClick={() => void saveWithCad()}
            >
              {savingPreview
                ? '正在保存…'
                : cadImporting
                  ? '正在识别 CAD…'
                  : cadDialog && cadDialog.selected.length > 0
                    ? `保存并导出（含 ${cadDialog.selected.length} 个 CAD）`
                    : '不选 CAD，直接保存导出'}
            </button>
          </>
        }
      >
        {cadDialog ? (
          <div
            className="space-y-3"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => void handleCadDrop(event)}
          >
            <div className="rounded border border-line bg-[#f9fafb] px-3 py-2 text-[12px] leading-5 text-slate-600">
              <div>
                本单塔型 <b className="text-brand">{cadDialog.model}</b> · {preview?.towerQty ?? 1} 台 ·{' '}
                {cadDialog.rows.length} 行
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                保存时会在采购清单库新建一个「塔型-单位名称-台数-日期」文件夹，里面放： Excel 1 份 · 合同/技术方案{' '}
                {analysis?.files.length ?? 0} 份 · CAD {cadDialog.selected.length} 份
              </div>
            </div>

            <div
              className={`rounded border-2 border-dashed px-4 py-3 transition-colors ${
                cadDragActive ? 'border-brand bg-[#eef5ff]' : 'border-[#cbd5e1] bg-[#fbfcfe]'
              } ${cadImporting || savingPreview ? 'pointer-events-none opacity-70' : ''}`}
              onDragEnter={(event) => {
                event.preventDefault()
                if (!cadImporting && !savingPreview) setCadDragActive(true)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={(event) => {
                const next = event.relatedTarget as Node | null
                if (next && event.currentTarget.contains(next)) return
                setCadDragActive(false)
              }}
              onDrop={(event) => void handleCadDrop(event)}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[13px] font-medium ${cadDragActive ? 'text-brand' : 'text-slate-700'}`}>
                  {cadImporting
                    ? '正在识别拖入的 CAD…'
                    : cadDragActive
                      ? '松手后识别 CAD'
                      : '把 DWG / DXF 拖到这里识别'}
                </span>
                <span className="rounded bg-[#eef5ff] px-1.5 py-0.5 text-[10px] text-brand">自动登记塔型卡</span>
              </div>
              <p className="mt-1 text-[11px] leading-5 text-slate-400">
                识别后自动复制到 CAD 图纸库，并登记到「{cadDialog.model}」卡；原文件不动。只收 dwg / dxf。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-slate-700">
                该塔型卡片里的 CAD 图纸（{cadDialog.candidates.length} 个，已选 {cadDialog.selected.length} 个）
              </span>
              <button
                type="button"
                className="text-[11px] text-brand hover:underline"
                disabled={cadDialog.candidates.length === 0 || cadImporting}
                onClick={() =>
                  setCadDialog((prev) =>
                    prev ? { ...prev, selected: prev.candidates.map((file) => file.path) } : prev
                  )
                }
              >
                全选
              </button>
              <button
                type="button"
                className="text-[11px] text-slate-500 hover:text-brand"
                disabled={cadDialog.selected.length === 0 || cadImporting}
                onClick={() => setCadDialog((prev) => (prev ? { ...prev, selected: [] } : prev))}
              >
                全不选
              </button>
              <button
                type="button"
                className="btn ml-auto h-7 px-2 text-[11px]"
                disabled={cadLoading || savingPreview || cadImporting}
                onClick={() => void pickMoreCad()}
              >
                手动选择其他 CAD…
              </button>
            </div>

            {cadLoading ? (
              <div className="rounded border border-line px-4 py-6 text-center text-[12px] text-slate-400">
                正在从「冷却塔项目文件 → CAD 图纸」里按塔型找 CAD…
              </div>
            ) : cadDialog.candidates.length === 0 ? (
              <div className="rounded border border-dashed border-[#d9c38a] bg-[#fffaf0] px-4 py-4 text-[12px] leading-6 text-[#7a5c1f]">
                这张塔型卡片下还没有登记 CAD 图纸。可以直接把 dwg/dxf 拖到上面的虚线框里识别， 会自动登记到「
                {cadDialog.model}」卡；也可以现在手动选，或先不选 CAD 直接保存导出。
              </div>
            ) : (
              <div className="max-h-[42vh] overflow-auto rounded border border-line">
                {cadDialog.candidates.map((file) => {
                  const checked = cadDialog.selected.includes(file.path)
                  return (
                    <label
                      key={file.path}
                      className="flex cursor-pointer items-start gap-2 border-b border-line/70 px-3 py-2 last:border-b-0 hover:bg-[#f7f9fc]"
                      title={file.path}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#1d5db1]"
                        checked={checked}
                        disabled={savingPreview}
                        onChange={(event) =>
                          setCadDialog((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  selected: event.target.checked
                                    ? [...prev.selected, file.path]
                                    : prev.selected.filter((item) => item !== file.path)
                                }
                              : prev
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-700">
                            {file.name}
                          </span>
                          <span className="shrink-0 rounded bg-[#f3eefb] px-1.5 py-0.5 text-[10px] text-[#5b3aa8]">
                            {file.ext ? file.ext.replace(/^\./, '').toUpperCase() : 'CAD'}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 text-[10px] text-slate-400">
                          <span>{file.workspaceName}</span>
                          <span>{formatBytes(file.sizeBytes)}</span>
                          <span>{formatDateTime(file.modifiedAt)}</span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">{file.path}</div>
                      </div>
                    </label>
                  )
                })}
              </div>
            )}

            <p className="text-[11px] leading-5 text-slate-400">
              拖入的 CAD 会先识别、复制到 CAD 图纸库并登记到当前塔型卡片，再随本单复制到新建的采购文件夹；原文件不动。
              不勾也能保存清单，之后再补登 CAD。每台塔要不同图纸时，把这台塔的多份 CAD
              都放进卡片，这里默认全选、可逐个取消。
            </p>
          </div>
        ) : null}
      </Modal>
  )
}
