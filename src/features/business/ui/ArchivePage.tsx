import { useEffect, useState } from 'react'
import { Archive, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { Badge, Button, ConfirmDialog, EmptyState, PageTemplate, Skeleton } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import type { ArchivePageResult } from '@features/business/types'
import { SectionCard } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

const EMPTY_PAGE: ArchivePageResult = { items: [], total: 0, page: 1, pageSize: 50, typeCounts: [] }

export default function ArchivePage(): JSX.Element {
  const [page, setPage] = useState(1)
  const [pageSize] = useState(50)
  const [typeFilter, setTypeFilter] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [keywordInput, setKeywordInput] = useState('')
  const [target, setTarget] = useState<ArchivePageResult['items'][number] | null>(null)

  const result = useApiData<ArchivePageResult>(
    () =>
      window.api.business.archive.page({
        entityType: typeFilter === 'all' ? undefined : typeFilter,
        keyword: keyword || undefined,
        page,
        pageSize
      }),
    EMPTY_PAGE,
    [typeFilter, keyword, page, pageSize]
  )

  useEffect(() => {
    setPage(1)
  }, [typeFilter, keyword])

  const totalPages = Math.max(1, Math.ceil(result.data.total / result.data.pageSize))

  return (
<PageTemplate
      variant="list"
        eyebrow="ARCHIVE & RESTORE"
        title="归档记录"
        description="供应商、报价、采购跟踪、里程碑、交付项、客户需求、质量检验、售后记录和库存材料归档后进入这里，不会被物理删除；可随时恢复。"
      
    >
      <SectionCard
        title="已归档记录"
        description={`共 ${result.data.total} 条；恢复后回到原业务列表，历史事件、流水与关联关系保持完整。`}
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <select
            className="input h-8 w-[180px]"
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            aria-label="按类型筛选"
          >
            <option value="all">全部类型（{result.data.typeCounts.reduce((sum, item) => sum + item.count, 0)}）</option>
            {result.data.typeCounts.map((type) => (
              <option key={type.entityType} value={type.entityType}>
                {type.typeLabel}（{type.count}）
              </option>
            ))}
          </select>
          <input
            className="input h-8 w-[220px]"
            placeholder="搜索归档标题，回车查询"
            value={keywordInput}
            onChange={(event) => setKeywordInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setKeyword(keywordInput.trim())
            }}
            aria-label="搜索归档记录"
          />
          <Button size="sm" onClick={() => setKeyword(keywordInput.trim())}>
            查询
          </Button>
          {(keyword || typeFilter !== 'all') && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setKeywordInput('')
                setKeyword('')
                setTypeFilter('all')
              }}
            >
              清空筛选
            </Button>
          )}
          <span className="ml-auto text-[12px] text-slate-500">
            第 {result.data.page} / {totalPages} 页
          </span>
        </div>
        {result.loading ? (
          <Skeleton className="h-[180px]" />
        ) : result.error ? (
          <div className="py-8 text-center text-[13px] text-slate-400">{result.error}</div>
        ) : result.data.total === 0 ? (
          <EmptyState icon={Archive} title="没有归档记录" description="业务页面删除记录后会归档到这里，而不是直接删除。" />
        ) : (
          <div className="space-y-2">
            {result.data.items.map((record) => {
              const blocked = record.entityType === 'after_sales_work_order' && Boolean(record.equipmentArchived)
              const archivedOrders = record.entityType === 'after_sales_equipment' ? (record.archivedWorkOrderCount ?? 0) : 0
              return (
                <div
                  key={`${record.entityType}:${record.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-raised/60 p-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="muted">{record.typeLabel}</Badge>
                      <span className="text-[14px] font-medium text-slate-800">{record.title}</span>
                    </div>
                    <div className="mt-1 text-[12px] text-slate-500">归档时间：{record.archivedAt.replace('T', ' ').slice(0, 19)}</div>
                    {blocked ? (
                      <div className="mt-1 text-[12px] text-warn">所属设备仍在归档，请先恢复设备档案（恢复设备会一并恢复其工单）</div>
                    ) : null}
                    {archivedOrders > 0 ? <div className="mt-1 text-[12px] text-slate-500">名下归档工单 {archivedOrders} 条，恢复设备时一并恢复</div> : null}
                  </div>
                  <Button
                    size="sm"
                    icon={<RotateCcw size={14} />}
                    disabled={blocked}
                    title={blocked ? '请先恢复该工单所属的设备档案' : undefined}
                    onClick={() => setTarget(record)}
                  >
                    {archivedOrders > 0 ? '恢复设备及工单' : '恢复'}
                  </Button>
                </div>
              )
            })}
          </div>
        )}
        {result.data.total > result.data.pageSize && (
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<ChevronLeft size={14} />}
              disabled={page <= 1 || result.loading}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              上一页
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= totalPages || result.loading}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            >
              下一页
              <ChevronRight size={14} />
            </Button>
          </div>
        )}
      </SectionCard>
      <ConfirmDialog
        open={Boolean(target)}
        title={target?.entityType === 'after_sales_equipment' ? '恢复设备档案' : '恢复归档记录'}
        impact={
          target?.entityType === 'after_sales_equipment' ? (
            <span>
              将恢复设备「{target.title}」
              {target.archivedWorkOrderCount ? `及其名下 ${target.archivedWorkOrderCount} 条归档服务工单` : '（名下没有归档工单）'}，历史事件与记录保持完整。
            </span>
          ) : (
            <span>将恢复「{target?.title}」到原业务列表，不会修改其他记录。</span>
          )
        }
        confirmLabel={target?.entityType === 'after_sales_equipment' ? '恢复设备及工单' : '恢复'}
        onClose={() => setTarget(null)}
        onConfirm={async () => {
          if (!target) return
          try {
            if (target.entityType === 'after_sales_equipment') {
              const outcome = await unwrap(window.api.business.archive.restoreEquipment(target.id))
              toastSuccess(outcome.restoredWorkOrderIds.length > 0 ? `已恢复设备及 ${outcome.restoredWorkOrderIds.length} 条工单` : '已恢复设备档案')
            } else {
              await unwrap(window.api.business.archive.restore(target.entityType, target.id))
              toastSuccess('已恢复')
            }
            setTarget(null)
            result.reload()
          } catch (error) {
            toastError(error instanceof Error ? error.message : '恢复失败')
          }
        }}
      />
    </PageTemplate>
  )
}