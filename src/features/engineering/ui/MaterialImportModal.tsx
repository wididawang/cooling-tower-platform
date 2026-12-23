import { useEffect, useState } from 'react'
import Modal from '@renderer/components/Modal'
import { DataTable, PrimaryButton, SecondaryButton } from '@renderer/components/v4'
import type { DataTableColumn } from '@renderer/components/v4'
import type { MaterialImportPreview, MaterialImportRow, MaterialImportRowInput } from '@shared/types'

interface Props {
  preview: MaterialImportPreview | null
  currentModelCode: string
  existingCount: number
  busy: boolean
  /** 导入到配置的用料：允许勾选「客户确认数量留空」，导完不再报「单台用量为空」 */
  showBlankConfirm?: boolean
  onCancel: () => void
  onConfirm: (rows: MaterialImportRowInput[], mode: 'append' | 'replace') => void
}

/** 拖入采购清单后先给一张预览：哪些行能导、哪些行数量要补，确认才写库 */
export default function MaterialImportModal({
  preview,
  currentModelCode,
  existingCount,
  busy,
  showBlankConfirm = false,
  onCancel,
  onConfirm
}: Props): JSX.Element {
  const [qtyEdits, setQtyEdits] = useState<Record<number, string>>({})
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [confirmBlank, setConfirmBlank] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setQtyEdits({})
    setMode('append')
    setConfirmBlank(false)
    setError(null)
  }, [preview])

  const rows = preview?.rows ?? []
  const skipped = preview?.skipped ?? []
  const warnCount = rows.filter((row) => row.warn).length
  const emptyQtyCount = rows.filter((row) => row.qtyPerTower === null).length
  const modelMismatch = Boolean(
    preview?.towerModel &&
      currentModelCode &&
      preview.towerModel.replace(/\s+/g, '').toUpperCase() !== currentModelCode.replace(/\s+/g, '').toUpperCase()
  )

  const qtyOf = (line: number, original: number | null): string =>
    line in qtyEdits ? (qtyEdits[line] ?? '') : original === null ? '' : String(original)
  const blankCount = rows.filter((row) => qtyOf(row.line, row.qtyPerTower).trim() === '').length

  const submit = (): void => {
    if (!preview) return
    const out: MaterialImportRowInput[] = []
    for (const row of rows) {
      const text = qtyOf(row.line, row.qtyPerTower).trim()
      let qty: number | null = null
      if (text) {
        const value = Number(text)
        if (!Number.isFinite(value) || value < 0) {
          setError(`第 ${row.line} 行的单台用量要填 0 以上的数字，不清楚就留空`)
          return
        }
        qty = value
      }
      out.push({
        category: row.category,
        spec: row.spec,
        unit: row.unit,
        qtyPerTower: qty,
        qtyBlankConfirmed: qty === null && confirmBlank,
        note: row.note
      })
    }
    setError(null)
    onConfirm(out, mode)
  }

  const columns: DataTableColumn<MaterialImportRow>[] = [
    { key: 'line', title: '行', width: 48, render: (row) => <span className="text-secondary">{row.line}</span> },
    { key: 'category', title: '分类', render: (row) => row.category },
    { key: 'spec', title: '规格', render: (row) => row.spec },
    { key: 'unit', title: '单位', width: 56, render: (row) => row.unit },
    {
      key: 'qty',
      title: '单台用量',
      width: 124,
      render: (row) => (
        <div>
          <input
            className={`v4-input v4-input-sm v4-input-num ${row.warn ? 'v4-input-error' : ''}`}
            value={qtyOf(row.line, row.qtyPerTower)}
            placeholder={confirmBlank ? '留空' : '待补'}
            aria-label={`第 ${row.line} 行单台用量`}
            onChange={(event) => setQtyEdits({ ...qtyEdits, [row.line]: event.target.value })}
          />
          {row.warn ? <div className="mt-0.5 text-[10.5px] leading-3 text-warning">{row.warn}</div> : null}
        </div>
      )
    },
    { key: 'note', title: '备注', render: (row) => <span className="whitespace-pre-line text-[11.5px] text-secondary">{row.note ?? ''}</span> }
  ]

  return (
    <Modal
      open={preview !== null}
      title={`识别用料 — ${preview?.fileName ?? ''}`}
      width={920}
      onClose={onCancel}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <SecondaryButton size="sm" disabled={busy} onClick={onCancel}>
            取消
          </SecondaryButton>
          <PrimaryButton size="sm" loading={busy} onClick={submit}>
            {busy ? '正在导入…' : `确认导入（${rows.length} 条）`}
          </PrimaryButton>
        </div>
      }
    >
      <div className="space-y-3 text-[12.5px]">
        <div className="text-secondary">
          识别到 <b className="text-primary">{rows.length}</b> 行物料
          {emptyQtyCount > 0 ? (
            <>
              ，其中 <b className="text-warning">{emptyQtyCount}</b> 行单台用量留空待补
            </>
          ) : null}
          {skipped.length > 0 ? (
            <>
              ，跳过 <b className="text-warning">{skipped.length}</b> 行
            </>
          ) : null}
          。留空的行可以在下表直接补，也可以导完再逐行编辑。
        </div>

        {modelMismatch ? (
          <div className="v4-notice v4-notice-warning">
            文件抬头型号是「{preview?.towerModel}」，当前配置的塔型是「{currentModelCode}」，确认没拖错文件。
          </div>
        ) : null}

        {preview?.towerModel && !modelMismatch ? (
          <div className="text-[11.5px] text-tertiary">
            文件抬头型号：{preview.towerModel}
            {preview.headerQty !== null ? ` · 数量：${preview.headerQty} 台` : ''}
          </div>
        ) : null}

        {(preview?.warnings ?? []).map((text, index) => (
          <div key={index} className="text-[11.5px] text-tertiary">
            {text}
          </div>
        ))}

        <div className="overflow-hidden rounded-[10px] border border-line">
          <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.line)} density="compact" maxHeight={360} ariaLabel="识别结果" />
        </div>

        {skipped.length > 0 ? (
          <div className="rounded-[10px] border border-line bg-surface3 p-3 text-[11.5px] text-secondary">
            <div className="mb-1 font-medium text-primary">跳过的行（需要手动补）</div>
            {skipped.map((item) => (
              <div key={item.line}>
                第 {item.line} 行：{item.summary || '（空）'} —— {item.reason}
              </div>
            ))}
          </div>
        ) : null}

        <div className="rounded-[10px] border border-dashed border-line p-3">
          <div className="mb-1.5 text-[12px] font-medium text-primary">写入方式</div>
          <label className="mb-1 flex cursor-pointer items-start gap-2">
            <input type="radio" className="mt-0.5" checked={mode === 'append'} onChange={() => setMode('append')} />
            <span>
              追加到现有物料
              <span className="ml-1 text-tertiary">（当前 {existingCount} 条；分类+规格相同的已有行跳过，不重复写）</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2">
            <input type="radio" className="mt-0.5" checked={mode === 'replace'} onChange={() => setMode('replace')} />
            <span>
              清空后覆盖
              <span className="ml-1 text-tertiary">
                （先删掉当前配置已有的 {existingCount} 条用料，再写入识别结果；旧版本快照仍可在配置版本里查）
              </span>
            </span>
          </label>
        </div>

        {showBlankConfirm && blankCount > 0 ? (
          <label className="flex cursor-pointer items-start gap-2 rounded-[10px] border border-dashed border-line p-3">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmBlank}
              onChange={(event) => setConfirmBlank(event.target.checked)}
            />
            <span>
              客户已确认这 {blankCount} 行单台用量就留空
              <span className="ml-1 text-tertiary">（导入后不再报「单台用量为空」；以后填上数量自动取消留空标记）</span>
            </span>
          </label>
        ) : null}

        {warnCount > 0 ? (
          <div className="text-[11.5px] text-warning">
            标黄行共 {warnCount} 条需要核对：备注提到库存的行，采购数量可能已扣减库存，所以单台用量留空，请按实际单台用量补上。
          </div>
        ) : null}

        {error ? <div className="text-[12px] text-critical">{error}</div> : null}
      </div>
    </Modal>
  )
}