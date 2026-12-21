import { useMemo, useState } from 'react'
import { FolderPlus, MessageSquareText, Plus, Trash2 } from 'lucide-react'
import type { CustomerRequirement, Project, RequirementStatus } from '@shared/types'
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, PageTemplate, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { CrudDialog, SectionCard, optionalText } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

type Filter = 'all' | RequirementStatus
const STATUS_LABEL: Record<RequirementStatus, string> = { pending: '待确认', reviewing: '技术评估', confirmed: '已确认', rejected: '不满足' }
const STATUS_TONE: Record<RequirementStatus, 'muted' | 'cyan' | 'ok' | 'danger'> = { pending: 'muted', reviewing: 'cyan', confirmed: 'ok', rejected: 'danger' }
const NEXT_ACTION: Record<RequirementStatus, { label: string; next: RequirementStatus }[]> = {
  pending: [{ label: '开始评估', next: 'reviewing' }],
  reviewing: [
    { label: '确认可行', next: 'confirmed' },
    { label: '判定不满足', next: 'rejected' }
  ],
  confirmed: [],
  rejected: [{ label: '重新评估', next: 'reviewing' }]
}

function todayText(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** 从需求标题和描述里猜塔型，猜不到就留空让用户填 */
function guessTowerType(item: CustomerRequirement): string {
  const text = `${item.title} ${item.requirementText ?? ''} ${item.pendingParams ?? ''}`
  const match = text.match(/(KBL|KEDK|DFNL|DFPL|GDNT|KEDB|KED|DFN|DFP)[-\s]?(\d{2,4})T/iu)
  return match ? `${match[1].toUpperCase()}-${match[2]}T` : ''
}

function guessProjectCode(item: CustomerRequirement): string {
  const tower = guessTowerType(item)
  return `${tower || 'KBL'}-${todayText()}`
}

export default function RequirementsPage(): JSX.Element {
  const [filter, setFilter] = useState<Filter>('all')
  const requirements = useApiData<CustomerRequirement[]>(() => window.api.business.requirements.list(), [])
  const projects = useApiData<Project[]>(() => window.api.project.list(), [])
  const [dialog, setDialog] = useState<{ open: boolean; item: CustomerRequirement | null }>({ open: false, item: null })
  const [removeTarget, setRemoveTarget] = useState<CustomerRequirement | null>(null)
  const [convertTarget, setConvertTarget] = useState<CustomerRequirement | null>(null)

  const projectOptions = useMemo(
    () => [{ value: '', label: '暂不关联项目' }, ...projects.data.map((p) => ({ value: p.id, label: `${p.code} ${p.name}` }))],
    [projects.data]
  )
  const filtered = filter === 'all' ? requirements.data : requirements.data.filter((item) => item.status === filter)
  const count = (status: RequirementStatus): number => requirements.data.filter((item) => item.status === status).length

  return (
<PageTemplate
      variant="list"
        eyebrow="CUSTOMER REQUIREMENTS"
        title="客户需求"
        description="记录客户需求与待确认参数，经技术评估确认后关联项目；需求本身不自动改写产品参数或项目配置。"
        actions={
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setDialog({ open: true, item: null })}>
            新增需求
          </Button>
        }
      
    >

      <Tabs<Filter>
        ariaLabel="需求状态筛选"
        value={filter}
        onChange={setFilter}
        items={[
          { value: 'all', label: '全部', count: requirements.data.length },
          { value: 'pending', label: '待确认', count: count('pending') },
          { value: 'reviewing', label: '技术评估', count: count('reviewing') },
          { value: 'confirmed', label: '已确认', count: count('confirmed') },
          { value: 'rejected', label: '不满足', count: count('rejected') }
        ]}
      />

      <SectionCard title="需求记录" description="口径：customer_requirements 表；状态流转为 待确认 → 技术评估 → 已确认/不满足，不满足后可重新评估。">
        {requirements.loading ? (
          <Skeleton className="h-[180px]" />
        ) : requirements.error ? (
          <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-slate-500">
            <span>{requirements.error}</span>
            <Button onClick={requirements.reload}>重试</Button>
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={MessageSquareText} title="没有需求记录" description="点击「新增需求」记录客户要求、待确认参数与技术评估结论。" />
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => (
              <div key={item.id} className="rounded-ctl border border-line bg-raised/60 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                      <span className="text-[14px] font-medium text-slate-800">{item.title}</span>
                      <span className="text-[12px] text-slate-500">{item.customerName}</span>
                      {item.projectCode ? <Badge tone="blue">{item.projectCode}</Badge> : null}
                    </div>
                    {item.requirementText ? <div className="mt-2 whitespace-pre-wrap text-[12px] leading-5 text-slate-600">{item.requirementText}</div> : null}
                    {item.pendingParams ? (
                      <div className="mt-1.5 text-[12px] text-[#f8d48c]">待确认参数：{item.pendingParams}</div>
                    ) : null}
                    {item.technicalNote ? <div className="mt-1 text-[12px] text-slate-500">技术评估：{item.technicalNote}</div> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {NEXT_ACTION[item.status].map((action) => (
                      <Button
                        key={action.next}
                        size="sm"
                        variant={action.next === 'confirmed' ? 'primary' : 'secondary'}
                        onClick={() => {
                          void unwrap(window.api.business.requirements.setStatus(item.id, action.next))
                            .then(() => {
                              toastSuccess('需求状态已更新')
                              requirements.reload()
                            })
                            .catch((err: unknown) => toastError(err instanceof Error ? err.message : '更新失败'))
                        }}
                      >
                        {action.label}
                      </Button>
                    ))}
                    <Button size="sm" onClick={() => setDialog({ open: true, item })}>
                      编辑
                    </Button>
                    {!item.projectId ? (
                      <Button size="sm" variant="primary" icon={<FolderPlus size={13} />} onClick={() => setConvertTarget(item)}>
                        转项目
                      </Button>
                    ) : null}
                    <IconButton icon={Trash2} label="删除需求" variant="danger" size="sm" onClick={() => setRemoveTarget(item)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <CrudDialog
        open={dialog.open}
        title={dialog.item ? '编辑客户需求' : '新增客户需求'}
        initial={{
          customerName: dialog.item?.customerName ?? '',
          projectId: dialog.item?.projectId ?? '',
          title: dialog.item?.title ?? '',
          requirementText: dialog.item?.requirementText ?? '',
          pendingParams: dialog.item?.pendingParams ?? '',
          technicalNote: dialog.item?.technicalNote ?? '',
          status: dialog.item?.status ?? 'pending'
        }}
        fields={[
          { name: 'customerName', label: '客户名称', required: true },
          { name: 'title', label: '需求标题', required: true },
          { name: 'projectId', label: '关联项目', type: 'select', wide: true, options: projectOptions },
          { name: 'requirementText', label: '需求描述', type: 'textarea' },
          { name: 'pendingParams', label: '待确认参数', type: 'textarea', placeholder: '逐条列出需客户或技术确认的参数' },
          { name: 'technicalNote', label: '技术评估', type: 'textarea' },
          {
            name: 'status',
            label: '状态',
            type: 'select',
            options: Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))
          }
        ]}
        onClose={() => setDialog({ open: false, item: null })}
        onSubmit={async (values) => {
          await unwrap(
            window.api.business.requirements.save({
              id: dialog.item?.id,
              customerName: values.customerName,
              projectId: optionalText(values.projectId),
              title: values.title,
              requirementText: optionalText(values.requirementText),
              pendingParams: optionalText(values.pendingParams),
              technicalNote: optionalText(values.technicalNote),
              status: values.status || 'pending'
            })
          )
          toastSuccess('需求已保存')
          requirements.reload()
        }}
      />

      <CrudDialog
        open={Boolean(convertTarget)}
        title="需求转项目"
        initial={{
          code: convertTarget ? guessProjectCode(convertTarget) : '',
          name: convertTarget ? `${convertTarget.customerName} ${guessTowerType(convertTarget) || convertTarget.title}`.trim() : '',
          customer: convertTarget?.customerName ?? '',
          towerType: convertTarget ? guessTowerType(convertTarget) : ''
        }}
        fields={[
          { name: 'code', label: '项目编号', required: true, hint: '不能和已有项目重复；保存时会按编号在项目根目录下建文件夹。' },
          { name: 'name', label: '项目名称', required: true },
          { name: 'customer', label: '客户' },
          { name: 'towerType', label: '塔型与台数', wide: true, hint: '如 KBL-300T一台 / KBL-500T五台；留空可以建完项目再补。' }
        ]}
        onClose={() => setConvertTarget(null)}
        onSubmit={async (values) => {
          if (!convertTarget) return
          await unwrap(
            window.api.business.requirements.convertToProject({
              requirementId: convertTarget.id,
              code: values.code,
              name: values.name,
              customer: optionalText(values.customer),
              towerType: optionalText(values.towerType)
            })
          )
          toastSuccess('已转成项目，需求状态置为已确认')
          setConvertTarget(null)
          requirements.reload()
          projects.reload()
        }}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="删除客户需求"
        impact={<span>将删除需求「{removeTarget?.title}」。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            await unwrap(window.api.business.requirements.remove(removeTarget.id))
            toastSuccess('已删除')
            setRemoveTarget(null)
            requirements.reload()
          } catch (err) {
            toastError(err instanceof Error ? err.message : '删除失败')
          }
        }}
      >
        删除后不可恢复，关联项目不受影响。
      </ConfirmDialog>
    </PageTemplate>
  )
}