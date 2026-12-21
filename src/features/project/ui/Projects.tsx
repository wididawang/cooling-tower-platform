import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { PROJECT_STATUSES } from '@shared/constants'
import type { AnalysisCandidate, Project, ProjectStatus } from '@shared/types'
import {
  inferTowerGroups,
  sanitizeTowerGroups,
  TOWER_KIND_LABELS,
  type TowerGroup,
  type TowerKind
} from '@shared/towerGroups'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { useProjectStore } from '@features/project/ui/store'
import { nextProjectCode, projectDateText, projectNameText } from '@features/project/ui/projectDraft'
import { formatDateTime, PROJECT_STATUS_BADGE } from '@renderer/utils/format'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { Button, PageTemplate } from '@renderer/components/ui'

const PROJECT_CODE_TARGET = {
  path: '/projects',
  anchorId: 'project-code',
  label: '项目台账 · 项目编号'
}
const PROJECT_NAME_TARGET = {
  path: '/projects',
  anchorId: 'project-name',
  label: '项目台账 · 项目名称'
}
const PROJECT_FORM_TARGET = {
  path: '/projects',
  anchorId: 'project-form',
  label: '项目台账 · 项目编辑窗口'
}

interface FormState {
  code: string
  name: string
  customer: string
  contractNo: string
  towerType: string
  status: ProjectStatus
  remark: string
}

const EMPTY_FORM: FormState = {
  code: '',
  name: '',
  customer: '',
  contractNo: '',
  towerType: '',
  status: '设计中',
  remark: ''
}

interface RecognizedDraft {
  fileNames: string
  onlineFiles: number
  warnings: string[]
}

interface DraftTowerGroup extends TowerGroup {
  key: string
}

function modelsInGroups(groups: DraftTowerGroup[]): string[] {
  return groups.flatMap((group) => group.models.map((model) => model.trim()).filter(Boolean))
}

function towerGroupLabel(groups: DraftTowerGroup[]): string {
  return modelsInGroups(groups).join(' / ')
}

function towerKindLabel(kind: TowerKind): string {
  return TOWER_KIND_LABELS[kind]
}

/** 一个项目可以有多个塔型，台账里用「 / 」分隔；编辑时拆成独立输入框 */
function splitTowerTypes(value: string | null | undefined): string[] {
  const rows = (value ?? '')
    .split(/\s*\/\s*/)
    .map((item) => item.trim())
    .filter(Boolean)
  return rows.length > 0 ? rows : ['']
}

function ProjectCard({
  project,
  onOpen,
  onEdit,
  onDelete
}: {
  project: Project
  onOpen: (id: string) => void
  onEdit: (project: Project) => void
  onDelete: (project: Project) => void
}): JSX.Element {
  return (
    <article className="v3-project-card">
      <div className="v3-project-card-head">
        <div className="min-w-0">
          <div className="v3-project-code">{project.code.replace(/#删除.*$/, '')}</div>
          <h3 className="v3-project-name" title={project.name}>
            {project.name}
          </h3>
          <div className="mt-1 truncate text-[11.5px] text-secondary">{project.customer ?? '客户未填写'}</div>
        </div>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[project.status]}`}>
          {project.status}
        </span>
      </div>

      <div className="v3-project-meta">
        <span className="chip chip-muted">塔型 · {project.towerType ?? '—'}</span>
        <span className="chip chip-muted">合同 · {project.contractNo ?? '—'}</span>
      </div>

      <div className="v3-project-foot">
        <span className="v3-project-updated">更新 {formatDateTime(project.updatedAt)}</span>
        <div className="v3-project-actions">
          <button type="button" className="btn h-7 px-2 text-[11.5px]" onClick={() => onOpen(project.id)}>
            详情
          </button>
          <button type="button" className="btn h-7 px-2 text-[11.5px]" onClick={() => onEdit(project)}>
            编辑
          </button>
          <button
            type="button"
            className="btn h-7 px-2 text-[11.5px] text-critical hover:text-critical"
            onClick={() => onDelete(project)}
          >
            删除
          </button>
        </div>
      </div>

      <div className="mt-2 text-[10.5px] leading-4 text-tertiary">
        阶段、里程碑与采购/生产关系在项目详情中维护；此处只展示台账字段。
      </div>
    </article>
  )
}

export default function Projects(): JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const items = useProjectStore((state) => state.items)
  const loading = useProjectStore((state) => state.loading)
  const keyword = useProjectStore((state) => state.keyword)
  const status = useProjectStore((state) => state.status)
  const setKeyword = useProjectStore((state) => state.setKeyword)
  const setStatus = useProjectStore((state) => state.setStatus)
  const load = useProjectStore((state) => state.load)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState<Project | null>(null)
  const [removingBusy, setRemovingBusy] = useState(false)
  const [deletedOpen, setDeletedOpen] = useState(false)
  const [deletedList, setDeletedList] = useState<Project[]>([])
  const [deletedLoading, setDeletedLoading] = useState(false)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [recognizing, setRecognizing] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [recognized, setRecognized] = useState<RecognizedDraft | null>(null)
  const [towerGroups, setTowerGroups] = useState<DraftTowerGroup[]>([])
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list')
  const towerGroupKeyRef = useRef(0)
  const autoCodeRef = useRef<string | null>(null)
  const autoNameRef = useRef<string | null>(null)

  function nextTowerGroupKey(): string {
    towerGroupKeyRef.current += 1
    return `tower-group-${towerGroupKeyRef.current}`
  }

  function emptyTowerGroups(): DraftTowerGroup[] {
    return [
      { key: nextTowerGroupKey(), kind: 'closed', label: towerKindLabel('closed'), models: [''] },
      { key: nextTowerGroupKey(), kind: 'open', label: towerKindLabel('open'), models: [''] }
    ]
  }

  function draftGroupsFromStored(groups: TowerGroup[] | null | undefined): DraftTowerGroup[] {
    const stored = sanitizeTowerGroups(groups)
    if (stored) {
      return stored.map((group) => ({ ...group, key: nextTowerGroupKey() }))
    }
    return emptyTowerGroups()
  }

  function groupsForProject(project: Project): DraftTowerGroup[] {
    if (project.towerGroups && project.towerGroups.length > 0) {
      return draftGroupsFromStored(project.towerGroups)
    }
    const inferred = inferTowerGroups(splitTowerTypes(project.towerType))
    return inferred.length > 0 ? draftGroupsFromStored(inferred) : emptyTowerGroups()
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 200)
    return () => window.clearTimeout(timer)
  }, [keyword, status, load])

  function setField<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  /** 修改塔型窗口：同步更新台账里的「模型1 / 模型2」；编号/名称仍是默认值时跟着重算 */
  function applyTowerGroups(nextGroups: DraftTowerGroup[]): void {
    const label = towerGroupLabel(nextGroups)
    setTowerGroups(nextGroups)
    const dateText = projectDateText(new Date())
    setForm((previous) => {
      const next = { ...previous, towerType: label }
      if (!editing && autoCodeRef.current !== null && previous.code === autoCodeRef.current) {
        const code = nextProjectCode(
          label,
          dateText,
          items.map((project) => project.code)
        )
        next.code = code
        autoCodeRef.current = code
      }
      if (!editing && autoNameRef.current !== null && previous.name === autoNameRef.current) {
        const name = projectNameText(previous.customer, label, dateText)
        next.name = name
        autoNameRef.current = name
      }
      return next
    })
  }

  function setTowerModel(groupKey: string, modelIndex: number, value: string): void {
    applyTowerGroups(
      towerGroups.map((group) =>
        group.key === groupKey
          ? { ...group, models: group.models.map((model, index) => (index === modelIndex ? value : model)) }
          : group
      )
    )
  }

  function addTowerModel(groupKey: string): void {
    if (modelsInGroups(towerGroups).length >= 6) return
    applyTowerGroups(
      towerGroups.map((group) => (group.key === groupKey ? { ...group, models: [...group.models, ''] } : group))
    )
  }

  function removeTowerModel(groupKey: string, modelIndex: number): void {
    applyTowerGroups(
      towerGroups.map((group) =>
        group.key === groupKey
          ? {
              ...group,
              models: group.models.length > 1 ? group.models.filter((_, index) => index !== modelIndex) : ['']
            }
          : group
      )
    )
  }

  function addTowerGroup(kind: TowerKind = 'other'): void {
    if (towerGroups.length >= 6) return
    applyTowerGroups([...towerGroups, { key: nextTowerGroupKey(), kind, label: towerKindLabel(kind), models: [''] }])
  }

  function setTowerGroupKind(groupKey: string, kind: TowerKind): void {
    applyTowerGroups(
      towerGroups.map((group) =>
        group.key === groupKey
          ? {
              ...group,
              kind,
              label:
                group.label.trim() && group.label !== towerKindLabel(group.kind) ? group.label : towerKindLabel(kind)
            }
          : group
      )
    )
  }

  function removeTowerGroup(groupKey: string): void {
    applyTowerGroups(towerGroups.filter((group) => group.key !== groupKey))
  }

  const openCreate = (): void => {
    setEditing(null)
    setRecognized(null)
    autoCodeRef.current = null
    autoNameRef.current = null
    setTowerGroups(emptyTowerGroups())
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  // 支持从新手引导或其他页面通过 /projects?new=1 直接打开新建项目表单
  useEffect(() => {
    if (new URLSearchParams(location.search).get('new') !== '1') return
    openCreate()
    // 只在每次导航进入（location.key 变化）时触发一次，避免打开后关掉又被重新打开
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key])

  const openEdit = (project: Project): void => {
    setEditing(project)
    setRecognized(null)
    autoCodeRef.current = null
    autoNameRef.current = null
    setTowerGroups(groupsForProject(project))
    setForm({
      code: project.code,
      name: project.name,
      customer: project.customer ?? '',
      contractNo: project.contractNo ?? '',
      towerType: project.towerType ?? '',
      status: project.status,
      remark: project.remark ?? ''
    })
    setFormOpen(true)
  }

  /** 把合同识别结果填进新建项目表单；编号和名称按规则先生成一份，用户仍可改 */
  const openRecognized = (candidate: AnalysisCandidate): void => {
    const now = new Date()
    const dateText = projectDateText(now)
    const towerNames = Array.from(
      new Set(
        [...(candidate.towers ?? []).map((tower) => tower.model.trim()), candidate.model?.trim() ?? ''].filter(
          (item) => item.length > 0
        )
      )
    ).slice(0, 4)
    const storedGroups = sanitizeTowerGroups(candidate.towerGroups)
    const recognizedGroups = storedGroups ?? inferTowerGroups(towerNames)
    const groups = recognizedGroups.length > 0 ? draftGroupsFromStored(recognizedGroups) : emptyTowerGroups()
    const towerLabel = towerGroupLabel(groups)
    const fallbackTower = towerLabel || '冷却塔'
    const customer = (candidate.customer ?? '').trim().slice(0, 60)
    const contractNo = (candidate.contractNo ?? '').trim().slice(0, 60)
    const code = nextProjectCode(
      fallbackTower,
      dateText,
      items.map((project) => project.code)
    )
    const name = projectNameText(customer, towerLabel, dateText)
    autoCodeRef.current = code
    autoNameRef.current = name
    setEditing(null)
    setRecognized({
      fileNames:
        candidate.files
          .map((file) => file.name)
          .filter(Boolean)
          .join('、') || '合同文件',
      onlineFiles: candidate.onlineFiles,
      warnings: candidate.notes.filter((note) => note.trim().length > 0).slice(0, 6)
    })
    setTowerGroups(groups)
    setForm({
      code,
      name,
      customer,
      contractNo,
      towerType: towerLabel,
      status: '设计中',
      remark: ''
    })
    setFormOpen(true)
  }

  /** 拖入 / 选择合同：优先用设置页里已启用的在线模型，没配置就用本机规则 */
  const runAnalysis = async (paths?: string[]): Promise<void> => {
    if (recognizing) return
    setRecognizing(true)
    try {
      let online = false
      try {
        const ai = await window.api.ai.get()
        online = ai.ok && ai.data.enabled
      } catch {
        // 读不到在线配置就按本机识别走，不阻断建项目
      }
      const result =
        paths && paths.length > 0
          ? await window.api.purchase.analyzePaths(paths, online)
          : await window.api.purchase.analyzeFiles(online)
      if (!result.ok) {
        toastError(`识别失败：${result.error}`)
        return
      }
      if (!result.data) return
      openRecognized(result.data)
    } finally {
      setRecognizing(false)
    }
  }

  const handleContractDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDropActive(false)
    if (recognizing) return
    const files = Array.from(event.dataTransfer.files)
    if (files.length === 0) {
      toastError('没有拿到拖入的文件，请改用「选择合同文件」')
      return
    }
    const paths = window.api.purchase.pathsFromDrop(files)
    if (paths.length === 0) {
      toastError('系统没读出拖入文件的路径，请改用「选择合同文件」')
      return
    }
    void runAnalysis(paths)
  }

  const submit = async (): Promise<void> => {
    if (form.code.trim().length === 0) {
      toastError('请填写项目编号', PROJECT_CODE_TARGET)
      return
    }
    if (form.name.trim().length === 0) {
      toastError('请填写项目名称', PROJECT_NAME_TARGET)
      return
    }
    setSaving(true)
    const result = editing
      ? await window.api.project.update({
          id: editing.id,
          patch: {
            code: form.code.trim(),
            name: form.name,
            customer: form.customer,
            contractNo: form.contractNo,
            towerType: form.towerType,
            towerGroups: sanitizeTowerGroups(towerGroups),
            status: form.status,
            remark: form.remark
          }
        })
      : await window.api.project.create({
          code: form.code,
          name: form.name,
          customer: form.customer,
          contractNo: form.contractNo,
          towerType: form.towerType,
          towerGroups: sanitizeTowerGroups(towerGroups),
          status: form.status,
          remark: form.remark
        })
    setSaving(false)
    if (!result.ok) {
      toastError(result.error, PROJECT_FORM_TARGET)
      return
    }
    toastSuccess(editing ? '项目已更新' : `项目 ${result.data.code} 已创建，目录已按规范生成`)
    setFormOpen(false)
    await load()
  }

  const confirmRemove = async (): Promise<void> => {
    if (!removing) return
    setRemovingBusy(true)
    const result = await window.api.project.remove(removing.id)
    setRemovingBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`项目 ${removing.code} 已删除（磁盘文件不动）`)
    setRemoving(null)
    await load()
  }

  const openDeleted = async (): Promise<void> => {
    setDeletedOpen(true)
    setDeletedLoading(true)
    const result = await window.api.project.listDeleted()
    setDeletedLoading(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setDeletedList(result.data)
  }

  const restoreProject = async (project: Project): Promise<void> => {
    setRestoringId(project.id)
    const result = await window.api.project.restore(project.id)
    setRestoringId(null)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(
      result.data.codeChanged
        ? `项目已恢复；原编号被占用，改成了 ${result.data.project.code}`
        : `项目 ${result.data.project.code} 已恢复到台账`
    )
    const listResult = await window.api.project.listDeleted()
    if (listResult.ok) setDeletedList(listResult.data)
    await load()
  }

  const displayCode = (project: Project): string => project.code.replace(/#删除.*$/, '')
  const statusCounts =
    status === '' && keyword.trim() === ''
      ? PROJECT_STATUSES.map((item) => ({
          status: item,
          count: items.filter((project) => project.status === item).length
        }))
      : null
  const STATUS_DOT: Record<string, string> = {
    设计中: 'bg-brand',
    切割中: 'bg-warning',
    组装中: 'bg-info',
    已交付: 'bg-success',
    已暂停: 'bg-critical'
  }

  return (
    <PageTemplate
      variant="list"
      eyebrow="PROJECT LEDGER"
      title="项目台账"
      description="项目编号、客户、合同号、塔型与资料目录集中管理；拖入合同可自动识别建项目。"
      actions={
        <>
          <Button variant="secondary" onClick={() => void openDeleted()}>
            最近删除
          </Button>
          <Button variant="primary" onClick={openCreate}>
            + 新建项目
          </Button>
        </>
      }
    >
      <div className="v3-list-head">
        <span className="v3-list-head-title">项目概览</span>
        <span className="v3-list-head-note">当前未筛选的全部项目 · 点击阶段卡片可只看对应状态</span>
      </div>

      {statusCounts ? (
        <div className="v3-project-overview">
          {statusCounts.map((entry) => (
            <button
              key={entry.status}
              type="button"
              onClick={() => setStatus(entry.status)}
              className="text-left transition-colors hover:bg-surface2"
              title={`只看「${entry.status}」项目`}
            >
              <span className="v3-metric-label">{entry.status}</span>
              <span className="v3-metric-value">
                {entry.count}
                <em>项</em>
              </span>
              <span className="v3-metric-note">{entry.count > 0 ? '台账数据' : '暂无'}</span>
            </button>
          ))}
          <div>
            <span className="v3-metric-label">合计</span>
            <span className="v3-metric-value">
              {items.length}
              <em>项</em>
            </span>
            <span className="v3-metric-note">当前台账</span>
          </div>
        </div>
      ) : null}

      {statusCounts ? (
        <div className="tech-panel flex flex-wrap items-center gap-2 p-2.5">
          <div className="mr-1">
            <div className="section-label">STAGE OVERVIEW</div>
            <div className="mt-0.5 text-[12px] font-medium text-primary">项目阶段总览</div>
          </div>
          <div className="flex flex-1 flex-wrap items-center gap-1.5">
            {statusCounts.map((entry) => (
              <button
                key={entry.status}
                type="button"
                onClick={() => setStatus(entry.status)}
                className="flex items-center gap-2 rounded-ctl border border-line bg-app-elevated/60 px-2.5 py-1.5 text-[12px] text-secondary transition-all hover:-translate-y-px hover:border-brand/50 hover:text-primary"
                title={`只看「${entry.status}」项目`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[entry.status] ?? 'bg-slate-400'}`} aria-hidden="true" />
                <span>{entry.status}</span>
                <span className="num font-semibold text-primary">{entry.count}</span>
              </button>
            ))}
          </div>
          <span className="text-[11px] text-tertiary">点击阶段只看对应项目</span>
        </div>
      ) : null}

      <div
        className={`flex flex-wrap items-center gap-3 rounded-card border border-dashed px-4 py-3 transition-colors ${
          dropActive ? 'border-brand bg-brand/10' : 'border-line bg-surface1 hover:border-brand/50'
        }`}
        onDragEnter={(event) => {
          event.preventDefault()
          setDropActive(true)
        }}
        onDragOver={(event) => {
          event.preventDefault()
          setDropActive(true)
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={handleContractDrop}
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-ctl border border-brand/25 bg-brand/10 text-[16px] text-brand">
          ⇩
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-primary">
            {recognizing ? '正在读取合同并识别…' : '拖入合同，自动建项目'}
          </div>
          <div className="mt-0.5 text-[11px] leading-5 text-tertiary">
            识别客户名称、合同号、塔型；默认编号为「塔型-项目创建日期」，名称为「客户名称+塔型+创建日期」，进去后都能改。设置页启用了联网识别时，只发送本机抽出的文字，不上传原文件。
          </div>
        </div>
        <Button variant="secondary" size="sm" disabled={recognizing} onClick={() => void runAnalysis()}>
          {recognizing ? '识别中…' : '选择合同文件'}
        </Button>
      </div>

      <div className="toolbar-sticky flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface1/85 px-3 py-2">
        <input
          className="input h-8 max-w-[280px]"
          placeholder="搜索编号 / 名称 / 客户"
          aria-label="搜索项目"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <select
          className="input h-8 max-w-[140px]"
          aria-label="按项目状态筛选"
          value={status}
          onChange={(event) => setStatus(event.target.value as ProjectStatus | '')}
        >
          <option value="">全部状态</option>
          {PROJECT_STATUSES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        {status ? (
          <button
            type="button"
            className="btn-ghost h-7 px-2 text-[12px]"
            onClick={() => setStatus('')}
          >
            清除状态筛选
          </button>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-tertiary">{loading ? '加载中…' : `共 ${items.length} 个项目`}</span>
          <div className="flex rounded-ctl border border-line bg-app-elevated p-0.5" role="group" aria-label="项目视图">
            <button
              type="button"
              className={`h-7 rounded-ctl px-2 text-[11.5px] transition-colors ${viewMode === 'list' ? 'bg-brand/15 text-brand' : 'text-secondary hover:text-primary'}`}
              onClick={() => setViewMode('list')}
            >
              列表
            </button>
            <button
              type="button"
              className={`h-7 rounded-ctl px-2 text-[11.5px] transition-colors ${viewMode === 'grid' ? 'bg-brand/15 text-brand' : 'text-secondary hover:text-primary'}`}
              onClick={() => setViewMode('grid')}
            >
              卡片
            </button>
          </div>
        </div>
      </div>

      <div className="v3-list-head">
        <span className="v3-list-head-title">{viewMode === 'grid' ? '项目工作看板' : '项目工作列表'}</span>
        <span className="v3-list-head-note">
          {viewMode === 'grid'
            ? '卡片展示台账字段；阶段、里程碑与采购/生产关系进入项目详情查看。'
            : '列表便于批量筛选与操作；点击编号或“详情”进入项目生命周期。'}
        </span>
      </div>

      {viewMode === 'grid' ? (
        items.length === 0 ? (
          <EmptyState
            title="还没有项目"
            description="点“新建项目”录入第一条，或把合同拖到上方自动识别。"
            action={
              <Button variant="primary" onClick={openCreate}>
                新建项目
              </Button>
            }
          />
        ) : (
          <div className="v3-project-grid">
            {items.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onOpen={(id) => navigate(`/projects/${id}`)}
                onEdit={openEdit}
                onDelete={setRemoving}
              />
            ))}
          </div>
        )
      ) : null}

      <div className={`tech-panel overflow-x-auto ${viewMode === 'grid' ? 'hidden' : ''}`}>
        {items.length === 0 ? (
          <EmptyState
            title="还没有项目"
            description="点“新建项目”录入第一条，或把合同拖到上方自动识别：编号用塔型-创建日期，保存时会自动在资料根目录下建好 7 个规范子目录。"
            action={
              <Button variant="primary" onClick={openCreate}>
                新建项目
              </Button>
            }
          />
        ) : (
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr>
                <th className="th w-[1%] whitespace-nowrap">编号</th>
                <th className="th min-w-[180px] whitespace-nowrap">名称</th>
                <th className="th w-[1%] whitespace-nowrap">客户</th>
                <th className="th w-[1%] whitespace-nowrap">塔型</th>
                <th className="th w-[1%] whitespace-nowrap">状态</th>
                <th className="th w-[1%] whitespace-nowrap">更新时间</th>
                <th className="th w-[120px] whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((project) => (
                <tr key={project.id} className="h-10 transition-colors hover:bg-brand/5">
                  <td className="td whitespace-nowrap font-mono text-primary">
                    <button
                      type="button"
                      className="text-brand hover:underline"
                      onClick={() => navigate(`/projects/${project.id}`)}
                    >
                      {displayCode(project)}
                    </button>
                  </td>
                  <td className="td min-w-[180px] whitespace-nowrap">{project.name}</td>
                  <td className="td whitespace-nowrap">{project.customer ?? '—'}</td>
                  <td className="td whitespace-nowrap">{project.towerType ?? '—'}</td>
                  <td className="td whitespace-nowrap">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[project.status]}`}>
                      {project.status}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap text-slate-500">{formatDateTime(project.updatedAt)}</td>
                  <td className="td whitespace-nowrap">
                    <div className="flex items-center gap-2 whitespace-nowrap">
                      <button
                        type="button"
                        className="text-brand hover:underline"
                        onClick={() => navigate(`/projects/${project.id}`)}
                      >
                        详情
                      </button>
                      <button type="button" className="text-brand hover:underline" onClick={() => openEdit(project)}>
                        编辑
                      </button>
                      <button
                        type="button"
                        className="text-critical hover:underline"
                        onClick={() => setRemoving(project)}
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={formOpen}
        title={
          editing
            ? `编辑项目 ${editing.code}`
            : modelsInGroups(towerGroups).length > 1
              ? `新建项目 · ${modelsInGroups(towerGroups).length} 个塔型`
              : '新建项目'
        }
        onClose={() => {
          if (!saving) setFormOpen(false)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={saving} onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={saving} onClick={() => void submit()}>
              {saving ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-x-4 gap-y-3" data-issue-anchor="project-form">
          {recognized ? (
            <div className="col-span-2 rounded border border-[#bcd0f0] bg-[#f4f7ff] px-3 py-2 text-[12px] leading-5 text-slate-600">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-800">已识别合同：{recognized.fileNames}</span>
                {recognized.onlineFiles > 0 ? (
                  <span className="rounded bg-[#e7f5eb] px-1.5 py-0.5 text-[11px] text-[#2f7d4a]">
                    在线识别 {recognized.onlineFiles} 份
                  </span>
                ) : (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">本机识别</span>
                )}
              </div>
              <div className="mt-0.5">
                客户、合同号、塔型已自动填入；编号和名称按规则先生成一份，下面的字段都可以改。
              </div>
              {recognized.warnings.length > 0 ? (
                <div className="mt-1 max-h-16 overflow-auto text-[11px] leading-5 text-[#8a5a00]">
                  {recognized.warnings.map((warning, index) => (
                    <div key={`${warning}-${index}`}>{warning}</div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <div>
            <label className="label">
              项目编号 <span className="text-[#b1352a]">*</span>
            </label>
            <input
              className="input font-mono"
              data-issue-anchor="project-code"
              placeholder="如 KBL-250T-2026-12-07"
              maxLength={40}
              value={form.code}
              onChange={(event) => setField('code', event.target.value)}
            />
            <div className="mt-1 text-[11px] text-slate-400">
              {editing
                ? '改编号会同时把项目文件夹改成新编号；文件夹被占用或新目录已存在时保存失败'
                : recognized
                  ? '默认按「塔型-项目创建日期」生成，可改'
                  : '客户简称-年月-流水，只允许中文/字母/数字/短横线'}
            </div>
          </div>
          <div>
            <label className="label">
              项目名称 <span className="text-[#b1352a]">*</span>
            </label>
            <input
              className="input"
              data-issue-anchor="project-name"
              placeholder="如 无锡某公司 KBL-250T 2026-12-07"
              value={form.name}
              onChange={(event) => setField('name', event.target.value)}
            />
            {recognized ? (
              <div className="mt-1 text-[11px] text-slate-400">默认按「客户名称+塔型+创建日期」生成，可改</div>
            ) : null}
          </div>
          <div>
            <label className="label">客户</label>
            <input
              className="input"
              value={form.customer}
              onChange={(event) => setField('customer', event.target.value)}
            />
          </div>
          <div>
            <label className="label">合同号</label>
            <input
              className="input"
              value={form.contractNo}
              onChange={(event) => setField('contractNo', event.target.value)}
            />
          </div>
          <div className="col-span-2">
            <div className="flex items-center justify-between">
              <label className="label">塔型窗口</label>
              <div className="flex items-center gap-2">
                {modelsInGroups(towerGroups).length > 0 ? (
                  <span className="text-[11px] text-[#1d63b8]">
                    {towerGroups.length} 个窗口 · {modelsInGroups(towerGroups).length} 个型号
                  </span>
                ) : null}
                <button
                  type="button"
                  className="text-[11px] text-brand hover:underline disabled:cursor-not-allowed disabled:text-slate-300"
                  disabled={towerGroups.length >= 6}
                  onClick={() => addTowerGroup('other')}
                >
                  + 添加窗口
                </button>
              </div>
            </div>
            {towerGroups.length === 0 ? (
              <div className="rounded border border-dashed border-line px-3 py-4 text-center text-[12px] text-slate-400">
                还没有塔型窗口。
                <button
                  type="button"
                  className="ml-2 text-brand hover:underline"
                  onClick={() => addTowerGroup('closed')}
                >
                  + 闭式塔窗口
                </button>
                <button type="button" className="ml-2 text-brand hover:underline" onClick={() => addTowerGroup('open')}>
                  + 开式塔窗口
                </button>
              </div>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {towerGroups.map((group) => (
                  <div key={group.key} className="overflow-hidden rounded border border-line bg-[#fafbfc]">
                    <div className="flex items-center gap-1.5 border-b border-line bg-white px-2 py-1.5">
                      <select
                        className="rounded border border-line bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#1d63b8] outline-none"
                        value={group.kind}
                        onChange={(event) => setTowerGroupKind(group.key, event.target.value as TowerKind)}
                      >
                        <option value="closed">闭式塔</option>
                        <option value="open">开式塔</option>
                        <option value="other">其他塔型</option>
                      </select>
                      <span className="text-[11px] text-slate-400">
                        {group.models.filter((model) => model.trim().length > 0).length} 个型号
                      </span>
                      <button
                        type="button"
                        className="ml-auto text-[11px] text-slate-500 hover:text-[#b1352a]"
                        onClick={() => removeTowerGroup(group.key)}
                      >
                        删除窗口
                      </button>
                    </div>
                    <div className="space-y-1.5 p-2">
                      {group.models.map((model, modelIndex) => (
                        <div key={`${group.key}-${modelIndex}`} className="flex items-center gap-1.5">
                          <input
                            className="input min-w-0 flex-1 py-1 text-[12px]"
                            value={model}
                            placeholder={
                              group.kind === 'closed'
                                ? '如 KBL-100T'
                                : group.kind === 'open'
                                  ? '如 KEDB-250T'
                                  : '如 200K'
                            }
                            onChange={(event) => setTowerModel(group.key, modelIndex, event.target.value)}
                          />
                          <button
                            type="button"
                            className="shrink-0 text-[11px] text-slate-500 hover:text-[#b1352a]"
                            onClick={() => removeTowerModel(group.key, modelIndex)}
                          >
                            删除
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="text-[11px] text-brand hover:underline disabled:cursor-not-allowed disabled:text-slate-300"
                        disabled={modelsInGroups(towerGroups).length >= 6}
                        onClick={() => addTowerModel(group.key)}
                      >
                        + 添加型号
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-1 text-[11px] text-slate-400">
              闭式塔和开式塔分开窗口保存；窗口和里面的型号都可以增删，台账里仍按「模型1 / 模型2」拼接。
            </div>
          </div>
          <div>
            <label className="label">状态</label>
            <select
              className="input"
              value={form.status}
              onChange={(event) => setField('status', event.target.value as ProjectStatus)}
            >
              {PROJECT_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className="label">备注</label>
            <textarea
              className="w-full rounded border border-line px-2 py-1.5 text-[13px] outline-none focus:border-brand"
              rows={3}
              value={form.remark}
              onChange={(event) => setField('remark', event.target.value)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={removing !== null}
        title="删除项目"
        width={440}
        onClose={() => {
          if (!removingBusy) setRemoving(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={removingBusy} onClick={() => setRemoving(null)}>
              取消
            </button>
            <button type="button" className="btn-danger" disabled={removingBusy} onClick={() => void confirmRemove()}>
              {removingBusy ? '删除中…' : '确认删除'}
            </button>
          </>
        }
      >
        <div className="text-[13px] leading-6 text-slate-700">
          确认删除项目 <span className="font-mono font-semibold">{removing?.code}</span> ？
          <div className="mt-2 text-[12px] text-slate-500">
            只从台账里移除（软删除），磁盘上的项目目录和文件一个都不会删。编号会被释放，之后可以用同一个编号重新建项目；删错了可以点右上角「最近删除」恢复。要彻底清理文件，请自己在资源管理器里处理。
          </div>
        </div>
      </Modal>

      <Modal open={deletedOpen} title="最近删除的项目" width={760} onClose={() => setDeletedOpen(false)}>
        <div className="space-y-3">
          <p className="text-[12px] leading-6 text-slate-500">
            这里只列台账里删掉的项目，磁盘上的项目目录和文件一直在。恢复只回台账；如果原编号已经被新项目占用，会自动改成「原编号-恢复」。
          </p>
          {deletedLoading ? (
            <div className="py-8 text-center text-[12px] text-slate-400">正在读最近删除…</div>
          ) : deletedList.length === 0 ? (
            <EmptyState title="最近删除是空的" description="删除项目后会在这里保留，方便误删后恢复。" />
          ) : (
            <div className="max-h-[420px] overflow-auto rounded border border-line">
              <table className="w-full border-collapse">
                <thead className="sticky top-0 z-10">
                  <tr>
                    <th className="th w-[1%] whitespace-nowrap">原编号</th>
                    <th className="th">项目名称</th>
                    <th className="th w-[150px]">客户</th>
                    <th className="th w-[135px]">删除时间</th>
                    <th className="th w-[90px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {deletedList.map((project) => (
                    <tr key={project.id} className="h-9 even:bg-[#fafbfc]">
                      <td className="td whitespace-nowrap font-mono text-slate-600">{displayCode(project)}</td>
                      <td className="td">{project.name}</td>
                      <td className="td">{project.customer ?? '—'}</td>
                      <td className="td whitespace-nowrap text-slate-500">{formatDateTime(project.deletedAt ?? '')}</td>
                      <td className="td">
                        <button
                          type="button"
                          className="text-brand hover:underline disabled:text-slate-300"
                          disabled={restoringId !== null}
                          onClick={() => void restoreProject(project)}
                        >
                          {restoringId === project.id ? '恢复中…' : '恢复'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>
    </PageTemplate>
  )
}
