import CustomerRequirementPanel from '@features/purchase/ui/CustomerRequirementPanel'
import Modal from '@renderer/components/Modal'
import { Fragment } from 'react'
import { PURCHASE_UNITS } from './EditableCells'
import { askConfirm } from '@renderer/store/confirmStore'
import { unitOfCategory } from '@features/purchase/main/categories'

import type { PurchasePageContext } from '../usePurchasePage'

export default function ConfirmAnalysisModal({ vm }: { vm: PurchasePageContext }) {
  const {
    addDraftRow, analysis, analysisForm, applyRequirement, cardHint, draftGroups, filesOpen, groupNotes, hasRowEdits,
    loadRows, materialScrollRef, missingSpecLines, openListPreview, patchRow, preview, qtyAutoNote, qtyOnlyMismatch,
    removeDraftRow, requirementUndo, rowDrafts, rowsBusy, rowsError, rowsNeedRefresh, setAnalysis, setAnalysisForm,
    setFilesOpen, setGroupNotes, setMissingSpecLines, setRequirementUndo, setRowDrafts,
  } = vm

  return (
      <Modal
        open={analysis !== null && preview === null && missingSpecLines === null && (analysis.towers?.length ?? 0) < 2}
        title="确认新订单 · 识别结果与本单材料"
        width={880}
        onClose={() => {
          setAnalysis(null)
          setMissingSpecLines(null)
        }}
        footer={
          <>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAnalysis(null)
                setMissingSpecLines(null)
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={
                !analysisForm.model.trim() || rowsBusy || rowDrafts.length === 0 || (qtyOnlyMismatch && !hasRowEdits)
              }
              onClick={() => openListPreview()}
            >
              确认，查看清单
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label">型号</label>
              <input
                className="input"
                value={analysisForm.model}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, model: event.target.value }))}
              />
              {analysis && analysis.modelOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.modelOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.model === option ? 'border-brand text-brand' : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, model: option }))}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">台数</label>
              <input
                className="input"
                inputMode="numeric"
                value={analysisForm.towerQty}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, towerQty: event.target.value }))}
              />
              {analysis && analysis.qtyOptions.length > 1 ? (
                <div className="mt-1 flex flex-wrap gap-1">
                  {analysis.qtyOptions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`rounded border px-1.5 py-0.5 text-[11px] ${
                        analysisForm.towerQty === String(option)
                          ? 'border-brand text-brand'
                          : 'border-line text-slate-500'
                      }`}
                      onClick={() => setAnalysisForm((prev) => ({ ...prev, towerQty: String(option) }))}
                    >
                      {option} 台
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div>
              <label className="label">单位名称</label>
              <input
                className="input"
                value={analysisForm.customer}
                onChange={(event) => setAnalysisForm((prev) => ({ ...prev, customer: event.target.value }))}
              />
            </div>
          </div>

          {cardHint ? (
            <div
              className={`rounded border px-3 py-2 text-[12px] ${
                cardHint.ok
                  ? 'border-[#cfe3d0] bg-[#f4faf5] text-[#2f6b3a]'
                  : 'border-[#eccfca] bg-[#fdf4f3] text-[#a8392c]'
              }`}
            >
              {cardHint.ok ? '✓ ' : '! '}
              {cardHint.text}
            </div>
          ) : null}

          {qtyAutoNote ? (
            <div
              className={`rounded border px-3 py-2 text-[12px] ${
                qtyAutoNote.tone === 'ok'
                  ? 'border-[#cfe3d0] bg-[#f4faf5] text-[#2f6b3a]'
                  : 'border-[#f0d9a8] bg-[#fffaf0] text-[#8a6d3b]'
              }`}
            >
              {qtyAutoNote.tone === 'ok' ? '✓ ' : '! '}
              {qtyAutoNote.text}
            </div>
          ) : null}

          <CustomerRequirementPanel
            currentModel={analysisForm.model}
            currentQty={Number(analysisForm.towerQty.trim() || '0')}
            rows={rowDrafts}
            onApply={applyRequirement}
          />

          {requirementUndo ? (
            <div className="flex flex-wrap items-center gap-2 rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              <span className="min-w-0 flex-1">已按客户要求替换：{requirementUndo.label}</span>
              <button
                type="button"
                className="btn h-7 px-2 text-[12px]"
                onClick={() => {
                  setRowDrafts(requirementUndo.rows)
                  setRequirementUndo(null)
                }}
              >
                撤销替换
              </button>
            </div>
          ) : null}

          <div className="rounded border border-line">
            <div className="flex items-center justify-between border-b border-line bg-[#f7f8fa] px-3 py-1.5">
              <span className="text-[12px] font-medium text-slate-700">本单材料（可逐行修改）</span>
              <span className="text-[11px] text-slate-400">
                {rowsBusy ? '正在按单台用料算…' : `共 ${rowDrafts.length} 行`}
              </span>
            </div>
            <div ref={materialScrollRef} className="max-h-[36vh] overflow-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th w-[92px]">组件</th>
                    <th className="th w-[150px]">规格</th>
                    <th className="th">名称</th>
                    <th className="th w-[76px] text-center">数量</th>
                    <th className="th w-[82px] text-center">单位</th>
                    <th className="th w-[46px]"></th>
                  </tr>
                </thead>
                <tbody>
                  {rowDrafts.length === 0 ? (
                    <tr>
                      <td className="td text-center text-[12px] text-slate-400" colSpan={6}>
                        {rowsBusy ? '正在读取单台用料…' : '还没有材料行，点下面「按单台用料重算」或「添加一行」'}
                      </td>
                    </tr>
                  ) : (
                    draftGroups
                      .filter((group) => rowDrafts.some((row) => row.category === group.key))
                      .map((group) => {
                        const groupRows = rowDrafts.filter((row) => row.category === group.key)
                        return (
                          <Fragment key={group.key}>
                            {groupRows.map((row) => {
                              const index = rowDrafts.indexOf(row)
                              return (
                                <tr key={row.key}>
                                  <td className="p-1">
                                    <select
                                      className="input h-7 w-full px-1 text-[12px]"
                                      value={row.category}
                                      onChange={(event) => {
                                        const category = event.target.value
                                        patchRow(row.key, {
                                          category,
                                          unit: unitOfCategory(category) ?? row.unit
                                        })
                                      }}
                                    >
                                      {draftGroups.map((item) => (
                                        <option key={item.key} value={item.key}>
                                          {item.name}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="p-1">
                                    <input
                                      className="input h-7 w-full px-1 text-[12px]"
                                      value={row.spec}
                                      placeholder={`第 ${index + 1} 行规格`}
                                      onChange={(event) => patchRow(row.key, { spec: event.target.value })}
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      className="input h-7 w-full px-1 text-[12px]"
                                      value={row.name}
                                      placeholder="可不填，默认跟组件同名"
                                      onChange={(event) => patchRow(row.key, { name: event.target.value })}
                                    />
                                  </td>
                                  <td className="p-1">
                                    <input
                                      className="input h-7 w-full px-1 text-center text-[12px]"
                                      inputMode="decimal"
                                      value={row.qty}
                                      onChange={(event) => patchRow(row.key, { qty: event.target.value })}
                                    />
                                  </td>
                                  <td className="p-1">
                                    <select
                                      className="input h-7 w-full px-1 text-[12px]"
                                      value={PURCHASE_UNITS.includes(row.unit) ? row.unit : ''}
                                      onChange={(event) => patchRow(row.key, { unit: event.target.value })}
                                    >
                                      {!PURCHASE_UNITS.includes(row.unit) ? (
                                        <option value="">{row.unit || '未填'}</option>
                                      ) : null}
                                      {PURCHASE_UNITS.map((unit) => (
                                        <option key={unit} value={unit}>
                                          {unit}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="p-1 text-center">
                                    <button
                                      type="button"
                                      className="text-[11px] text-[#a8392c] hover:underline"
                                      title="删掉这一行（只影响本单）"
                                      onClick={() => removeDraftRow(row.key)}
                                    >
                                      删除
                                    </button>
                                  </td>
                                </tr>
                              )
                            })}
                            <tr key={`${group.key}-note`} className="bg-[#fbfcfd]">
                              <td className="px-2 py-1.5" colSpan={6}>
                                <div className="flex items-center gap-2">
                                  <span className="shrink-0 text-[11px] text-slate-500">组件备注 · {group.name}</span>
                                  <input
                                    className="input h-7 min-w-0 flex-1 px-2 text-[12px]"
                                    value={groupNotes[group.key] ?? ''}
                                    placeholder="本组件备注（可选），随订单保存"
                                    onChange={(event) =>
                                      setGroupNotes((prev) => ({ ...prev, [group.key]: event.target.value }))
                                    }
                                  />
                                </div>
                              </td>
                            </tr>
                          </Fragment>
                        )
                      })
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
              <button type="button" className="btn h-7 px-2 text-[12px]" disabled={rowsBusy} onClick={addDraftRow}>
                ＋ 添加一行
              </button>
              <button
                type="button"
                className="btn h-7 px-2 text-[12px]"
                disabled={rowsBusy}
                onClick={() => {
                  void (async () => {
                    if (
                      hasRowEdits &&
                      !(await askConfirm({
                        title: '按单台用料重算',
                        description: '按单台用料重算会覆盖下面手改过的行，继续吗？'
                      }))
                    )
                      return
                    const qty = Number(analysisForm.towerQty.trim() || '0')
                    void loadRows(analysisForm.model, Number.isInteger(qty) ? qty : 0)
                  })()
                }}
              >
                按单台用料重算
              </button>
              {rowsNeedRefresh && rowDrafts.length > 0 ? (
                <span className="text-[11px] text-[#c0392b]">型号 / 台数改过了，材料还是老参数算的</span>
              ) : null}
              <span className="ml-auto text-[11px] text-slate-400">只改这张订单，不回写单台用料卡</span>
            </div>
          </div>

          {rowsError ? (
            <div className="rounded border border-[#eccfca] bg-[#fdf4f3] px-3 py-2 text-[12px] text-[#a8392c]">
              {rowsError}
            </div>
          ) : null}

          {analysis && (analysis.projectName || analysis.contractNo) ? (
            <div className="flex flex-wrap gap-x-5 gap-y-1 rounded border border-line bg-[#fafbfc] px-3 py-2 text-[12px] text-slate-600">
              {analysis.projectName ? (
                <span>
                  <span className="text-slate-400">项目：</span>
                  {analysis.projectName}
                </span>
              ) : null}
              {analysis.contractNo ? (
                <span>
                  <span className="text-slate-400">合同号：</span>
                  {analysis.contractNo}
                </span>
              ) : null}
              {(analysis.onlineFiles ?? 0) > 0 ? (
                <span className="text-[#2f7d4a]">在线识别 {analysis.onlineFiles} 份</span>
              ) : null}
            </div>
          ) : null}

          {analysis && analysis.notes.length > 0 ? (
            <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] text-[#8a6d3b]">
              {analysis.notes.map((note) => (
                <div key={note}>· {note}</div>
              ))}
            </div>
          ) : null}

          <div className="rounded border border-line">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left"
              onClick={() => setFilesOpen((prev) => !prev)}
            >
              <span className="text-[12px] text-slate-700">
                识别依据 · {analysis?.files.length ?? 0} 个文件
                {analysis && analysis.files.length > 0
                  ? ` · ${analysis.files.reduce((sum, file) => sum + file.charCount, 0)} 字`
                  : ''}
              </span>
              <span className="text-[11px] text-slate-400">{filesOpen ? '收起' : '展开'}</span>
            </button>
            {filesOpen ? (
              <div className="space-y-2 border-t border-line px-3 py-2">
                {analysis?.files.map((file) => (
                  <div key={file.path} className="rounded border border-line px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="truncate text-[12px] font-medium text-slate-700">{file.name}</span>
                      <span className="ml-2 shrink-0 text-[11px] text-slate-400">
                        {file.online ? (
                          <span className="mr-1 rounded bg-[#ecf7ee] px-1 py-0.5 text-[#2f7d4a]">在线</span>
                        ) : null}
                        {file.textSource === 'ocr' ? (
                          <span className="mr-1 rounded bg-[#eef4ff] px-1 py-0.5 text-[#2f6fed]">OCR</span>
                        ) : null}
                        {file.ext.replace('.', '').toUpperCase()} · {file.charCount} 字
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      型号：{file.model ?? '未识别'} · 台数：{file.towerQty ?? '未识别'}
                      {file.circulation ? ` · 循环水量：${file.circulation}` : ''}
                      {(file.online?.customer ?? file.customer)
                        ? ` · 甲方：${file.online?.customer ?? file.customer}`
                        : ''}
                      {file.online?.contractNo ? ` · 合同号：${file.online.contractNo}` : ''}
                    </div>
                    {file.online?.summary ? (
                      <div className="mt-1 rounded bg-[#f7f9fb] px-2 py-1 text-[11px] leading-5 text-slate-600">
                        {file.online.summary}
                      </div>
                    ) : null}
                    {file.online && (file.online.keyTerms.length > 0 || file.online.risks.length > 0) ? (
                      <div className="mt-1 space-y-1 text-[11px] leading-5">
                        {file.online.keyTerms.length > 0 ? (
                          <div className="text-slate-500">
                            <span className="text-slate-400">关键条款：</span>
                            {file.online.keyTerms.join('；')}
                          </div>
                        ) : null}
                        {file.online.risks.length > 0 ? (
                          <div className="text-[#8a6d3b]">
                            <span className="text-slate-400">需核对：</span>
                            {file.online.risks.join('；')}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {file.snippets.length > 0 ? (
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-400">
                        {file.snippets.map((snippet) => (
                          <div key={snippet} className="truncate">
                            「{snippet}」
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {file.textSource === 'ocr' ? (
                      <div className="mt-1 text-[11px] text-[#8a6d3b]">
                        扫描件 / 图片，已用本机 OCR 读取，型号和台数请核对
                      </div>
                    ) : null}
                    {file.warnings.length > 0 && !file.model && !file.towerQty ? (
                      <div className="mt-1 text-[11px] text-[#c0392b]">{file.warnings.join('；')}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <p className="text-[11px] leading-5 text-slate-400">
            {(analysis?.onlineFiles ?? 0) > 0
              ? '文字在本机抽取，在线模型只接收文字、不上传原 PDF/Word；扫描件先走本机 OCR。在线结果仅作辅助，型号、台数、客户和条款请人工核对。'
              : '本机识别（不联网）：xlsx / docx / pdf 直读文字，扫描件和图片走 Windows 自带 OCR；老 .doc、字太小或拍糊了可能读不全。'}
          </p>
        </div>
      </Modal>
  )
}
