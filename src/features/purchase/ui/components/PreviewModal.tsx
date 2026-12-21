import Modal from '@renderer/components/Modal'

import type { PurchasePageContext } from '../usePurchasePage'

export default function PreviewModal({ vm }: { vm: PurchasePageContext }) {
  const {
    analysisForm, changeExportDir, exportDir, openExportFolder, preview, previewGroups, projects, savePreviewAndExport,
    savedOrderId, savingPreview, setAnalysis, setAnalysisForm, setPreview, setSavedOrderId,
  } = vm

  return (
      <Modal
        open={preview !== null}
        title="确认采购清单 · 保存后自动导出"
        width={780}
        onClose={() => {
          if (savingPreview) return
          // 单子已经存好了，关窗就是结束这次建单，别再把「确认新订单」翻出来重复建
          if (savedOrderId !== null) {
            setPreview(null)
            setAnalysis(null)
            setSavedOrderId(null)
            return
          }
          setPreview(null)
        }}
        footer={
          <>
            {savedOrderId === null ? (
              <button type="button" className="btn" disabled={savingPreview} onClick={() => setPreview(null)}>
                返回修改
              </button>
            ) : null}
            <button
              type="button"
              className="btn-primary"
              disabled={savingPreview}
              onClick={() => void savePreviewAndExport()}
            >
              {savingPreview ? '正在保存…' : savedOrderId !== null ? '重新导出 Excel' : '保存并导出 Excel'}
            </button>
          </>
        }
      >
        {preview ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-600">
              <span className="rounded bg-[#eef4fb] px-2 py-0.5 text-[13px] font-medium text-brand">
                {preview.model}
              </span>
              <span>{preview.towerQty} 台</span>
              <span className="text-slate-400">单台用料卡 {preview.cardModel}</span>
              <span className="text-slate-400">
                共 {previewGroups.length} 组 · {preview.rows.length} 行
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-slate-500">单位名称</span>
              <input
                className="input h-7"
                value={analysisForm.customer}
                disabled={savedOrderId !== null}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
                placeholder="可不填，保存后还能在详情里改"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="shrink-0 text-[11px] text-slate-500">关联项目</span>
              <select
                className="input h-7"
                value={analysisForm.projectId}
                disabled={savedOrderId !== null}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, projectId: event.target.value }))}
              >
                <option value="">不关联项目</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.code} · {project.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="max-h-[44vh] overflow-auto rounded border border-line">
              <table className="w-full table-fixed">
                <thead>
                  <tr>
                    <th className="th w-[210px]">规格</th>
                    <th className="th">名称</th>
                    <th className="th w-[96px] text-center">数量</th>
                    <th className="th w-[64px] text-center">单位</th>
                  </tr>
                </thead>
                {previewGroups.map((group) => {
                  const rows = preview.rows.filter((row) => row.category === group.key)
                  return (
                    <tbody key={group.key}>
                      <tr className="bg-[#f7f8fa]">
                        <td className="td font-medium text-slate-700" colSpan={4}>
                          {group.name}
                          <span className="ml-2 text-[11px] font-normal text-slate-400">{rows.length} 行</span>
                        </td>
                      </tr>
                      {rows.map((row, index) => (
                        <tr key={`${group.key}-${index}`}>
                          <td className="td">{row.spec}</td>
                          <td className="td">{row.name}</td>
                          <td className="td text-center font-medium">{row.qty}</td>
                          <td className="td text-center">{row.unit}</td>
                        </tr>
                      ))}
                      {group.note ? (
                        <tr>
                          <td className="td text-[11px] text-slate-500" colSpan={4}>
                            组件备注：{group.note}
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  )
                })}
              </table>
            </div>

            <div className="flex items-start gap-2 rounded border border-line bg-[#f9fafb] px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-500">
                  采购清单库（保存后新建「塔型-单位-台数-日期」文件夹，导出 Excel + 合同/方案 + CAD）
                </div>
                <div className="mt-0.5 break-all font-mono text-[12px] text-slate-700">{exportDir || '未设置'}</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="btn h-7 px-2 text-[12px]"
                  title="在资源管理器里打开采购清单保存目录"
                  onClick={() => void openExportFolder()}
                >
                  打开文件夹 ↗
                </button>
                <button
                  type="button"
                  className="btn h-7 shrink-0 px-2 text-[12px]"
                  disabled={savingPreview}
                  onClick={() => void changeExportDir()}
                >
                  更改
                </button>
              </div>
            </div>

            <p className="text-[11px] leading-5 text-slate-400">
              材料行在上一步按「单台用量 × {preview.towerQty} 台」算出来，也可以逐行改；这里看到的就是保存后进库的内容。
              改数只写这张订单，单台用料卡不动。
              {preview.skippedRows > 0 ? `另有 ${preview.skippedRows} 行单台用量为 0，不参与采购。` : ''}
              {savedOrderId !== null
                ? '这张单已经存好了，这个窗口现在只负责把 Excel 写出去。'
                : '点「保存并导出」才会建单；关掉窗口不会留下任何单据。'}
            </p>
          </div>
        ) : null}
      </Modal>
  )
}
