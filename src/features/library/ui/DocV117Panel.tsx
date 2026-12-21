import { useCallback, useEffect, useState } from 'react'
import type { DocumentQualityReport, DocumentVersionRecord } from '@features/documents/main/documentsV117Repo'
import type { Result } from '@shared/result'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  effective: '已生效',
  void: '已作废',
  superseded: '已替代'
}

function unwrap<T>(response: Result<T>, fallback: string): T {
  if (!response.ok) throw new Error(response.error || fallback)
  return response.data
}

/** V1.17 技术资料治理：生命周期、版本链、全文索引与数据质量 */
export default function DocV117Panel({ docId, onChanged }: { docId: number | null; onChanged: () => void }): JSX.Element {
  const [versions, setVersions] = useState<DocumentVersionRecord[]>([])
  const [quality, setQuality] = useState<DocumentQualityReport | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<DocumentVersionRecord[] | null>(null)
  const [note, setNote] = useState('')
  const [nextVersion, setNextVersion] = useState('')
  const [pickedFile, setPickedFile] = useState('')
  const [busy, setBusy] = useState('')

  const loadVersions = useCallback(async () => {
    if (!docId) return
    try {
      setVersions(unwrap(await window.api.business.documentsV117.versions(docId), '读取版本历史失败'))
    } catch (error) {
      toastError(error instanceof Error ? error.message : '读取版本历史失败')
    }
  }, [docId])

  const loadQuality = useCallback(async () => {
    try {
      setQuality(unwrap(await window.api.business.documentsV117.quality(), '读取资料质量报告失败'))
    } catch (error) {
      toastError(error instanceof Error ? error.message : '读取资料质量报告失败')
    }
  }, [])

  useEffect(() => {
    void loadVersions()
  }, [loadVersions])

  useEffect(() => {
    void loadQuality()
  }, [loadQuality])

  const run = async (key: string, action: () => Promise<void>): Promise<void> => {
    setBusy(key)
    try {
      await action()
    } catch (error) {
      toastError(error instanceof Error ? error.message : '操作失败')
    } finally {
      setBusy('')
    }
  }

  const setStatus = (status: 'draft' | 'effective' | 'void' | 'superseded'): Promise<void> =>
    run(`status-${status}`, async () => {
      if (!docId) return
      unwrap(await window.api.business.documentsV117.setLifecycle({ id: docId, status, note: note.trim() || null }), '切换资料状态失败')
      toastSuccess(`资料状态已设为「${STATUS_LABEL[status]}」`)
      setNote('')
      await loadVersions()
      await loadQuality()
      onChanged()
    })

  const createVersion = (): Promise<void> =>
    run('version', async () => {
      if (!docId || !pickedFile || !nextVersion.trim()) throw new Error('请先选择新版本文件并填写版本号（如 V1.1）')
      unwrap(
        await window.api.business.documentsV117.createVersion({
          sourceId: docId,
          filePath: pickedFile,
          version: nextVersion.trim(),
          note: note.trim() || null
        }),
        '创建新版本失败'
      )
      toastSuccess('新版本已创建，旧版本标记为已替代')
      setNextVersion('')
      setPickedFile('')
      setNote('')
      await loadVersions()
      await loadQuality()
      onChanged()
    })

  const search = (): Promise<void> =>
    run('search', async () => {
      const keyword = query.trim()
      if (keyword.length < 3) throw new Error('全文检索至少输入 3 个字')
      setHits(unwrap(await window.api.business.documentsV117.searchFulltext({ query: keyword, limit: 30 }), '全文检索失败'))
    })

  const indexPending = (): Promise<void> =>
    run('index', async () => {
      const result = unwrap(await window.api.business.documentsV117.indexPending(30), '重建全文索引失败')
      toastSuccess(`全文索引完成：成功 ${result.processed}，失败 ${result.failed}，剩余待处理 ${result.pending}`)
      await loadQuality()
    })

  const current = versions.find((item) => item.id === docId) ?? versions[0]

  return (
    <div className="mt-3 space-y-3 rounded-ctl border border-line bg-[#0b1b2a] p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-slate-700">版本与生命周期</span>
        {current ? <span className="chip chip-cyan">{STATUS_LABEL[current.docStatus] ?? current.docStatus}</span> : null}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['draft', 'effective', 'void', 'superseded'] as const).map((status) => (
          <button
            key={status}
            type="button"
            className="btn h-7 px-2 text-[11px]"
            disabled={busy !== '' || !docId || current?.docStatus === status}
            onClick={() => void setStatus(status)}
          >
            {STATUS_LABEL[status]}
          </button>
        ))}
        <button type="button" className="btn h-7 px-2 text-[11px]" disabled={busy !== ''} onClick={() => void indexPending()}>
          重建待处理全文索引
        </button>
      </div>

      {versions.length > 0 ? (
        <div className="space-y-1">
          {versions.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
              <span className="chip chip-muted">#{item.id}</span>
              <span>{item.version || '未标版本'}</span>
              <span>{STATUS_LABEL[item.docStatus] ?? item.docStatus}</span>
              <span>全文：{item.fulltextStatus}</span>
              {item.supersedesId ? <span className="text-slate-400">替代 #{item.supersedesId}</span> : null}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-[11px] text-slate-400">暂无版本记录。</div>
      )}

      <div className="space-y-1.5 border-t border-line/70 pt-2">
        <input className="input h-7 w-full text-[11px]" placeholder="操作备注（可选）" value={note} onChange={(event) => setNote(event.target.value)} />
        <div className="flex gap-1.5">
          <input
            className="input h-7 min-w-0 flex-1 text-[11px]"
            placeholder="新版本号，如 V1.1"
            value={nextVersion}
            onChange={(event) => setNextVersion(event.target.value)}
          />
          <button
            type="button"
            className="btn h-7 px-2 text-[11px]"
            disabled={busy !== ''}
            onClick={() =>
              void run('pick', async () => {
                const picked = unwrap(await window.api.documents.pickFiles(), '选择文件失败')
                if (picked[0]) setPickedFile(picked[0])
              })
            }
          >
            选择文件
          </button>
          <button type="button" className="btn-primary h-7 px-2 text-[11px]" disabled={busy !== ''} onClick={() => void createVersion()}>
            创建新版本
          </button>
        </div>
        {pickedFile ? <div className="mono break-all text-[10px] text-slate-400">{pickedFile}</div> : null}
      </div>

      <div className="space-y-1.5 border-t border-line/70 pt-2">
        <div className="flex gap-1.5">
          <input
            className="input h-7 min-w-0 flex-1 text-[11px]"
            placeholder="全文检索（至少 3 个字）"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="button" className="btn h-7 px-2 text-[11px]" disabled={busy !== ''} onClick={() => void search()}>
            检索
          </button>
        </div>
        {hits ? (
          hits.length === 0 ? (
            <div className="text-[11px] text-slate-400">未命中已索引的技术资料正文。</div>
          ) : (
            <div className="space-y-1">
              {hits.slice(0, 6).map((item) => (
                <div key={item.id} className="text-[11px] text-slate-600">
                  #{item.id} {item.title} · {item.version || '未标版本'} · {STATUS_LABEL[item.docStatus] ?? item.docStatus}
                </div>
              ))}
            </div>
          )
        ) : null}
      </div>

      {quality ? (
        <div className="border-t border-line/70 pt-2 text-[11px] text-slate-500">
          <div className="flex items-center justify-between">
            <span>资料质量：缺文件 {quality.missingFiles.length} · 重复哈希 {quality.duplicateHashes.length} · 无效路径 {quality.invalidPaths.length} · 版本冲突 {quality.versionConflicts.length} · 待索引 {quality.pendingFulltext} · 索引失败 {quality.failedFulltext.length}</span>
            <button type="button" className="text-[10px] text-slate-400 hover:text-slate-700" onClick={() => void loadQuality()}>
              刷新
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}