import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DragEvent } from 'react'
import { ChevronDown, ChevronRight, Copy, RefreshCw, SquareArrowOutUpRight } from 'lucide-react'
import type {
  ConfigDetail,
  ConfigMaterial,
  ConfigSummary,
  EngineeringModel,
  FileSetDetail,
  MaterialImportPreview,
  MaterialImportRowInput
} from '@shared/types'
import Modal from '@renderer/components/Modal'
import {
  DataTable,
  DetailPanel,
  EmptyState,
  InfoCard,
  PageContainer,
  PageTitle,
  PrimaryButton,
  SearchInput,
  SecondaryButton,
  SelectInput,
  StatusBadge
} from '@renderer/components/v4'
import type { DataTableColumn, DataTableRowProps, DetailTab } from '@renderer/components/v4'
import { askConfirm } from '@renderer/store/confirmStore'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import MaterialImportModal from './MaterialImportModal'

/**
 * 工程资料库（V4.0 极简商务风）：
 * 左：产品型号与配置树  |  中：资料列表（型号 / 规格 / 配置 / 资料状态 / 文件状态 / 更新时间）
 * 右：详情面板（基本参数 / 单台用料 / CAD 文件 / Inventor 文件 / 版本）。
 * 业务逻辑与接口沿用 V4.0 P1/P3：配置改动自动升版；工程文件只读绑定，不复制、不改原始文件。
 */

const CATEGORY_LABELS: Record<string, string> = { closed: '闭式', open: '开式' }
const CATEGORY_OPTIONS = [
  { value: 'closed', label: '闭式' },
  { value: 'open', label: '开式' }
]

interface ConfigFormState {
  mode: 'create' | 'edit' | 'copy'
  code: string
  name: string
  category: string
  description: string
}

interface MaterialFormState {
  id: string | null
  category: string
  spec: string
  unit: string
  qty: string
  confirmBlank: boolean
  note: string
}

interface SpecFormState {
  id: string | null
  key: string
  name: string
  value: string
  unit: string
}

const EMPTY_MATERIAL: MaterialFormState = {
  id: null,
  category: '',
  spec: '',
  unit: '',
  qty: '',
  confirmBlank: false,
  note: ''
}
const EMPTY_SPEC: SpecFormState = { id: null, key: '', name: '', value: '', unit: '' }

function statusLabel(status: string): string {
  if (status === 'active') return '启用'
  if (status === 'disabled') return '停用'
  return status
}

const ROLE_LABELS: Record<string, string> = {
  cad_main: 'CAD 主图',
  cad: 'CAD 图纸',
  iam: 'Inventor 装配',
  ipt: 'Inventor 零件',
  other: '其他'
}

interface BindingForm {
  sourceRoot: string
  cadDirectory: string
  cadMainFile: string
  inventorDirectory: string
  inventorAssemblyFile: string
}

const EMPTY_BINDING: BindingForm = {
  sourceRoot: '',
  cadDirectory: '',
  cadMainFile: '',
  inventorDirectory: '',
  inventorAssemblyFile: ''
}

/** 列表里的两列实时状态：由 configDetail + fileSet 现算，不新增后端字段 */
interface ConfigLiveStatus {
  data: 'complete' | 'incomplete' | 'error'
  file: 'bound' | 'unbound' | 'missing'
}

type DetailTabKey = 'basic' | 'materials' | 'cad' | 'inventor' | 'versions'

function dataStatusBadge(state: ConfigLiveStatus['data'] | undefined): JSX.Element {
  if (state === 'complete') return <StatusBadge tone="success" dot>完整</StatusBadge>
  if (state === 'incomplete') return <StatusBadge tone="warning" dot>待补全</StatusBadge>
  if (state === 'error') return <StatusBadge tone="danger" dot>有错误</StatusBadge>
  return <StatusBadge tone="neutral">—</StatusBadge>
}

function fileStatusBadge(state: ConfigLiveStatus['file'] | undefined): JSX.Element {
  if (state === 'bound') return <StatusBadge tone="success" dot>已绑定</StatusBadge>
  if (state === 'missing') return <StatusBadge tone="danger" dot>缺失</StatusBadge>
  if (state === 'unbound') return <StatusBadge tone="neutral">未绑定</StatusBadge>
  return <StatusBadge tone="neutral">—</StatusBadge>
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toastSuccess('已复制完整路径')
  } catch {
    toastError('复制失败：系统剪贴板不可用')
  }
}

export default function EngineeringPage(): JSX.Element {
  const [models, setModels] = useState<EngineeringModel[]>([])
  const [configs, setConfigs] = useState<ConfigSummary[]>([])
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null)
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ConfigDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  // 列表筛选
  const [keyword, setKeyword] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [dataFilter, setDataFilter] = useState('all')
  const [statusMap, setStatusMap] = useState<Record<string, ConfigLiveStatus>>({})
  const [activeTab, setActiveTab] = useState<DetailTabKey>('basic')

  const [modelModalOpen, setModelModalOpen] = useState(false)
  const [modelForm, setModelForm] = useState({ code: '', note: '' })
  const [configModal, setConfigModal] = useState<ConfigFormState | null>(null)
  const [materialForm, setMaterialForm] = useState<MaterialFormState>(EMPTY_MATERIAL)
  const [specForm, setSpecForm] = useState<SpecFormState>(EMPTY_SPEC)
  const [materialDragOver, setMaterialDragOver] = useState(false)
  const [materialImport, setMaterialImport] = useState<MaterialImportPreview | null>(null)
  const [materialImportBusy, setMaterialImportBusy] = useState(false)
  const [draggingMaterialId, setDraggingMaterialId] = useState<string | null>(null)
  const [dragOverMaterialId, setDragOverMaterialId] = useState<string | null>(null)

  const [fileSet, setFileSet] = useState<FileSetDetail | null>(null)
  const [binding, setBinding] = useState<BindingForm>(EMPTY_BINDING)
  const [fileBusy, setFileBusy] = useState(false)
  const configId = detail?.config.id ?? null
  const configRevision = detail?.config.currentRevisionId ?? null

  const refreshLists = useCallback(async (): Promise<{ models: EngineeringModel[]; configs: ConfigSummary[] }> => {
    const [modelRes, configRes] = await Promise.all([window.api.engineering.models(), window.api.engineering.configs()])
    if (!modelRes.ok) toastError(modelRes.error)
    if (!configRes.ok) toastError(configRes.error)
    const nextModels = modelRes.ok ? modelRes.data : []
    const nextConfigs = configRes.ok ? configRes.data : []
    setModels(nextModels)
    setConfigs(nextConfigs)
    return { models: nextModels, configs: nextConfigs }
  }, [])

  const loadDetail = useCallback(async (configId: string | null): Promise<void> => {
    if (!configId) {
      setDetail(null)
      return
    }
    const res = await window.api.engineering.configDetail(configId)
    if (!res.ok) {
      toastError(res.error)
      return
    }
    setDetail(res.data)
  }, [])

  // 首次进入：拉塔型与配置，自动选中第一个塔型的第一套配置
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const lists = await refreshLists()
      if (cancelled) return
      const firstModel = lists.models[0]?.id ?? null
      setSelectedModelId(firstModel)
      const firstConfig = lists.configs.find((item) => item.towerModelId === firstModel)?.id ?? null
      setSelectedConfigId(firstConfig)
      setLoading(false)
      await loadDetail(firstConfig)
    })()
    return () => {
      cancelled = true
    }
  }, [refreshLists, loadDetail])

  // 列表的「资料状态 / 文件状态」：逐套配置取详情与工程文件状态现算
  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (configs.length === 0) {
        setStatusMap({})
        return
      }
      const pairs = await Promise.all(
        configs.map(async (cfg) => {
          const [detailRes, fileRes] = await Promise.all([
            window.api.engineering.configDetail(cfg.id),
            window.api.engineering.fileSet(cfg.id)
          ])
          let data: ConfigLiveStatus['data'] = 'complete'
          if (detailRes.ok) {
            if (detailRes.data.issues.some((issue) => issue.level === 'error')) data = 'error'
            else if (detailRes.data.issues.some((issue) => issue.level === 'warn')) data = 'incomplete'
          }
          let file: ConfigLiveStatus['file'] = 'unbound'
          if (fileRes.ok && fileRes.data.set) {
            file = fileRes.data.issues.some((issue) => issue.level === 'error') ? 'missing' : 'bound'
          }
          return [cfg.id, { data, file }] as const
        })
      )
      if (cancelled) return
      setStatusMap(Object.fromEntries(pairs))
    })()
    return () => {
      cancelled = true
    }
  }, [configs])

  // 当前配置的工程文件绑定：只读拉取，切配置或配置升版后重新读取
  useEffect(() => {
    if (!configId) {
      setFileSet(null)
      setBinding(EMPTY_BINDING)
      return
    }
    let cancelled = false
    void (async () => {
      const res = await window.api.engineering.fileSet(configId)
      if (cancelled) return
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setFileSet(res.data)
      setBinding({
        sourceRoot: res.data.set?.sourceRoot ?? '',
        cadDirectory: res.data.set?.cadDirectory ?? '',
        cadMainFile: res.data.set?.cadMainFile ?? '',
        inventorDirectory: res.data.set?.inventorDirectory ?? '',
        inventorAssemblyFile: res.data.set?.inventorAssemblyFile ?? ''
      })
    })()
    return () => {
      cancelled = true
    }
  }, [configId, configRevision])

  const runFileAction = async (
    action: () => Promise<{ ok: true; data: FileSetDetail } | { ok: false; error: string }>,
    successText?: string
  ): Promise<void> => {
    if (fileBusy) return
    setFileBusy(true)
    try {
      const res = await action()
      if (!res.ok) {
        toastError(res.error)
        return
      }
      setFileSet(res.data)
      if (successText) toastSuccess(successText)
    } finally {
      setFileBusy(false)
    }
  }

  const pickBindingPath = async (field: keyof BindingForm, mode: 'dir' | 'file'): Promise<void> => {
    const labels: Record<keyof BindingForm, string> = {
      sourceRoot: '选择原始资料根目录',
      cadDirectory: '选择 CAD 图纸目录',
      cadMainFile: '选择 CAD 主图',
      inventorDirectory: '选择 Inventor 模型目录',
      inventorAssemblyFile: '选择 Inventor 装配主文件'
    }
    const current = binding[field].trim()
    const fallbackDir = binding.cadDirectory.trim() || binding.inventorDirectory.trim() || undefined
    const input = {
      title: labels[field],
      defaultPath: mode === 'dir' ? current || fallbackDir : fallbackDir,
      extensions: field === 'cadMainFile' ? ['dwg', 'dxf'] : field === 'inventorAssemblyFile' ? ['iam'] : undefined
    }
    const picked =
      mode === 'dir' ? await window.api.engineering.pickDir(input) : await window.api.engineering.pickFile(input)
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    setBinding((prev) => ({ ...prev, [field]: picked.data as string }))
  }

  const saveBinding = async (): Promise<void> => {
    if (!detail) return
    const toValue = (value: string): string | null => value.trim() || null
    await runFileAction(
      () =>
        window.api.engineering.saveFileBinding({
          configurationId: detail.config.id,
          sourceRoot: toValue(binding.sourceRoot),
          cadDirectory: toValue(binding.cadDirectory),
          cadMainFile: toValue(binding.cadMainFile),
          inventorDirectory: toValue(binding.inventorDirectory),
          inventorAssemblyFile: toValue(binding.inventorAssemblyFile)
        }),
      '工程文件绑定已保存'
    )
    await refreshLists()
    await loadDetail(detail.config.id)
  }

  const scanFiles = async (): Promise<void> => {
    if (!detail) return
    await runFileAction(
      () => window.api.engineering.scanFileSet({ configurationId: detail.config.id }),
      '目录扫描完成，已刷新文件索引（原始文件未改动）'
    )
  }

  const checkFiles = async (): Promise<void> => {
    if (!detail) return
    await runFileAction(() => window.api.engineering.checkFileSet(detail.config.id), '文件状态已检查')
  }

  const openFile = async (absPath: string): Promise<void> => {
    const res = await window.api.engineering.openFile(absPath)
    if (!res.ok) toastError(res.error)
  }

  const openFolder = async (absPath: string): Promise<void> => {
    const res = await window.api.engineering.openFolder(absPath)
    if (!res.ok) toastError(res.error)
  }

  const selectModel = (modelId: string): void => {
    setSelectedModelId(modelId)
    const first = configs.find((item) => item.towerModelId === modelId)?.id ?? null
    setSelectedConfigId(first)
    setMaterialForm(EMPTY_MATERIAL)
    setSpecForm(EMPTY_SPEC)
    setActiveTab('basic')
    void loadDetail(first)
  }

  const selectConfig = (configId: string): void => {
    setSelectedConfigId(configId)
    setMaterialForm(EMPTY_MATERIAL)
    setSpecForm(EMPTY_SPEC)
    void loadDetail(configId)
  }

  /** 刷新索引：重拉列表 + 对当前配置做一次只读目录扫描 */
  const refreshIndex = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await refreshLists()
      const canScan = Boolean(fileSet?.set && (fileSet.set.cadDirectory || fileSet.set.inventorDirectory))
      if (detail && canScan) {
        const res = await window.api.engineering.scanFileSet({ configurationId: detail.config.id })
        if (!res.ok) toastError(res.error)
        else setFileSet(res.data)
      }
      if (detail) await loadDetail(detail.config.id)
      toastSuccess('索引已刷新')
    } finally {
      setRefreshing(false)
    }
  }

  /** 改动后：把接口返回的最新详情落到界面，同时刷新列表统计 */
  const applyDetail = useCallback(
    async (next: ConfigDetail): Promise<void> => {
      setDetail(next)
      setSelectedModelId(next.config.towerModelId)
      setSelectedConfigId(next.config.id)
      await refreshLists()
    },
    [refreshLists]
  )

  /** 统一处理写操作：防重复点击、报错走问题弹窗、成功后回填详情 */
  const runAction = async (
    action: () => Promise<{ ok: true; data: ConfigDetail } | { ok: false; error: string }>,
    successText?: string
  ): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    try {
      const res = await action()
      if (!res.ok) {
        toastError(res.error)
        return false
      }
      await applyDetail(res.data)
      if (successText) toastSuccess(successText)
      return true
    } finally {
      setBusy(false)
    }
  }

  const submitModel = async (): Promise<void> => {
    const code = modelForm.code.trim()
    if (!code) {
      toastError('先填塔型名称')
      return
    }
    if (busy) return
    setBusy(true)
    try {
      const res = await window.api.engineering.createModel({ modelCode: code, note: modelForm.note.trim() || undefined })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      await refreshLists()
      setModelModalOpen(false)
      setModelForm({ code: '', note: '' })
      setSelectedModelId(res.data.id)
      setSelectedConfigId(null)
      setDetail(null)
      toastSuccess(`塔型「${res.data.modelCode}」已建档`)
    } finally {
      setBusy(false)
    }
  }

  const openCreateConfig = (): void => {
    if (!selectedModelId) {
      toastError('先在左边选一个塔型')
      return
    }
    setConfigModal({ mode: 'create', code: '', name: '', category: 'closed', description: '' })
  }

  const openCopyConfig = (): void => {
    if (!detail) return
    setConfigModal({
      mode: 'copy',
      code: '',
      name: `${detail.config.configurationName} 副本`,
      category: detail.config.productCategory ?? 'closed',
      description: ''
    })
  }

  const openEditConfig = (): void => {
    if (!detail) return
    setConfigModal({
      mode: 'edit',
      code: detail.config.configurationCode,
      name: detail.config.configurationName,
      category: detail.config.productCategory ?? 'closed',
      description: detail.config.description ?? ''
    })
  }

  const submitConfig = async (): Promise<void> => {
    if (!configModal) return
    const code = configModal.code.trim()
    const name = configModal.name.trim()
    if (!name) {
      toastError('配置名称不能为空')
      return
    }
    if (configModal.mode !== 'edit' && !code) {
      toastError('配置编码不能为空')
      return
    }
    let ok = false
    if (configModal.mode === 'create') {
      if (!selectedModelId) return
      ok = await runAction(
        () =>
          window.api.engineering.createConfig({
            towerModelId: selectedModelId,
            configurationCode: code,
            configurationName: name,
            productCategory: configModal.category,
            description: configModal.description.trim() || undefined
          }),
        '配置已新建'
      )
    } else if (configModal.mode === 'copy' && detail) {
      ok = await runAction(
        () =>
          window.api.engineering.duplicateConfig({
            sourceId: detail.config.id,
            configurationCode: code,
            configurationName: name
          }),
        '配置已复制'
      )
    } else if (detail) {
      ok = await runAction(
        () =>
          window.api.engineering.updateConfig({
            id: detail.config.id,
            configurationName: name,
            productCategory: configModal.category,
            description: configModal.description.trim() || undefined
          }),
        '配置信息已保存'
      )
    }
    if (ok) setConfigModal(null)
  }

  const toggleConfigStatus = async (): Promise<void> => {
    if (!detail) return
    const nextStatus = detail.config.status === 'active' ? 'disabled' : 'active'
    await runAction(
      () =>
        window.api.engineering.updateConfig({
          id: detail.config.id,
          configurationName: detail.config.configurationName,
          productCategory: detail.config.productCategory ?? undefined,
          description: detail.config.description ?? undefined,
          status: nextStatus
        }),
      nextStatus === 'active' ? '配置已启用' : '配置已停用'
    )
  }

  const removeConfigRow = async (cfg: ConfigSummary): Promise<void> => {
    if (busy) return
    const confirmed = await askConfirm({
      title: `删除配置「${cfg.configurationName}」？`,
      description: '删除后不可恢复。已保存的客户订单不受影响；磁盘上的 CAD / Inventor 文件不会被删。',
      impact: `会同时删除：物料 ${cfg.materialCount} 条、规格参数 ${cfg.specCount} 条、全部版本记录和工程文件绑定。`
    })
    if (!confirmed) return
    setBusy(true)
    try {
      const res = await window.api.engineering.removeConfig(cfg.id)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const lists = await refreshLists()
      if (selectedModelId === cfg.towerModelId && selectedConfigId === cfg.id) {
        const next = lists.configs.find((item) => item.towerModelId === cfg.towerModelId)?.id ?? null
        setSelectedConfigId(next)
        setMaterialForm(EMPTY_MATERIAL)
        setSpecForm(EMPTY_SPEC)
        await loadDetail(next)
      }
      toastSuccess(`配置「${cfg.configurationName}」已删除`)
    } finally {
      setBusy(false)
    }
  }

  const removeModelRow = async (model: EngineeringModel): Promise<void> => {
    if (model.configCount > 0) {
      toastError(`塔型「${model.modelCode}」下还有 ${model.configCount} 套配置，先删配置再删塔型`)
      return
    }
    if (busy) return
    const confirmed = await askConfirm({ title: `删除塔型「${model.modelCode}」？`, description: '删除后不可恢复。' })
    if (!confirmed) return
    setBusy(true)
    try {
      const res = await window.api.engineering.removeModel(model.id)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      const lists = await refreshLists()
      if (selectedModelId === model.id) {
        const nextModel = lists.models[0]?.id ?? null
        const nextConfig = nextModel ? lists.configs.find((item) => item.towerModelId === nextModel)?.id ?? null : null
        setSelectedModelId(nextModel)
        setSelectedConfigId(nextConfig)
        setMaterialForm(EMPTY_MATERIAL)
        setSpecForm(EMPTY_SPEC)
        await loadDetail(nextConfig)
      }
      toastSuccess(`塔型「${model.modelCode}」已删除`)
    } finally {
      setBusy(false)
    }
  }

  const submitMaterial = async (): Promise<void> => {
    if (!detail) return
    const category = materialForm.category.trim()
    const spec = materialForm.spec.trim()
    const unit = materialForm.unit.trim()
    if (!category || !spec || !unit) {
      toastError('分类、规格、单位都要填')
      return
    }
    const qtyText = materialForm.qty.trim()
    let qtyPerTower: number | null = null
    if (qtyText) {
      const parsed = Number(qtyText)
      if (!Number.isFinite(parsed) || parsed < 0) {
        toastError('单台用量要填非负数字，不清楚可以留空')
        return
      }
      qtyPerTower = parsed
    }
    const qtyBlankConfirmed = qtyPerTower === null && materialForm.confirmBlank
    const ok = materialForm.id
      ? await runAction(
          () =>
            window.api.engineering.updateMaterial({
              id: materialForm.id as string,
              configurationId: detail.config.id,
              category,
              spec,
              unit,
              qtyPerTower,
              qtyBlankConfirmed,
              note: materialForm.note.trim() || undefined
            }),
          '物料已修改，配置已升版'
        )
      : await runAction(
          () =>
            window.api.engineering.addMaterial({
              configurationId: detail.config.id,
              category,
              spec,
              unit,
              qtyPerTower,
              qtyBlankConfirmed,
              note: materialForm.note.trim() || undefined
            }),
          '已添加物料，配置已升版'
        )
    if (ok) setMaterialForm(EMPTY_MATERIAL)
  }

  /** 客户确认漏填数量的行就留空：打上标记后不再报「单台用量为空」 */
  const confirmBlankQty = async (): Promise<void> => {
    if (!detail) return
    await runAction(
      () => window.api.engineering.confirmBlankQty({ configurationId: detail.config.id }),
      '已标记客户确认数量留空，取消对应提醒'
    )
  }

  const removeMaterial = async (row: ConfigMaterial): Promise<void> => {
    if (!detail) return
    const confirmed = await askConfirm({
      title: `删除物料「${row.category} ${row.spec}」？`,
      description: '删除后配置会自动升版，旧版本保留可查。'
    })
    if (!confirmed) return
    await runAction(
      () => window.api.engineering.removeMaterial({ id: row.id, configurationId: detail.config.id }),
      '物料已删除，配置已升版'
    )
  }

  /** 拖动用料行调整顺序：把拖的那行插到目标行位置，整组顺序存库并升版 */
  const reorderMaterials = async (fromId: string, toId: string): Promise<void> => {
    if (!detail || fromId === toId) return
    const ids = detail.materials.map((row) => row.id)
    const fromIndex = ids.indexOf(fromId)
    const toIndex = ids.indexOf(toId)
    if (fromIndex < 0 || toIndex < 0) return
    ids.splice(fromIndex, 1)
    ids.splice(toIndex, 0, fromId)
    await runAction(
      () => window.api.engineering.reorderMaterials({ configurationId: detail.config.id, orderedIds: ids }),
      '用料顺序已调整，配置已升版'
    )
  }

  /** 拖入采购清单 Excel：拿真实路径交给主进程解析，识别结果先进预览窗 */
  const readDroppedMaterialFile = async (files: File[]): Promise<void> => {
    if (!detail || files.length === 0) return
    const paths = window.api.purchase.pathsFromDrop(files)
    const target = paths.find((item) => /\.(xlsx|xlsm)$/i.test(item)) ?? paths[0]
    if (!target) {
      toastError('没拿到文件路径，请从资源管理器直接拖 Excel 文件进来')
      return
    }
    if (!/\.(xlsx|xlsm)$/i.test(target)) {
      toastError('只认 .xlsx 格式的采购清单或订单配置表')
      return
    }
    if (materialImportBusy) return
    setMaterialImportBusy(true)
    try {
      const res = await window.api.engineering.parseMaterialImport(target)
      if (!res.ok) {
        toastError(res.error)
        return
      }
      if (res.data.rows.length === 0) {
        toastError(res.data.skipped.length > 0 ? '这个文件里的行都缺型号规格，没识别出能导入的物料' : '这个文件里没识别出物料行')
        return
      }
      setMaterialImport(res.data)
    } finally {
      setMaterialImportBusy(false)
    }
  }

  const onMaterialDragOver = (event: DragEvent<HTMLElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!materialDragOver) setMaterialDragOver(true)
  }

  const onMaterialDragLeave = (event: DragEvent<HTMLElement>): void => {
    const next = event.relatedTarget as Node | null
    if (next && event.currentTarget.contains(next)) return
    setMaterialDragOver(false)
  }

  const onMaterialDrop = (event: DragEvent<HTMLElement>): void => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setMaterialDragOver(false)
    void readDroppedMaterialFile(Array.from(event.dataTransfer.files ?? []))
  }

  const confirmMaterialImport = async (rows: MaterialImportRowInput[], mode: 'append' | 'replace'): Promise<void> => {
    if (!detail || !materialImport || materialImportBusy) return
    setMaterialImportBusy(true)
    try {
      const res = await window.api.engineering.importMaterials({
        configurationId: detail.config.id,
        mode,
        sourceName: materialImport.fileName,
        rows
      })
      if (!res.ok) {
        toastError(res.error)
        return
      }
      await applyDetail(res.data.detail)
      const parts: string[] = []
      if (res.data.removed > 0) parts.push(`覆盖 ${res.data.removed} 条`)
      parts.push(`新增 ${res.data.added} 条`)
      if (res.data.skippedExisting > 0) parts.push(`跳过已有 ${res.data.skippedExisting} 条`)
      toastSuccess(`已导入用料：${parts.join('，')}，配置已升版`)
      setMaterialImport(null)
    } finally {
      setMaterialImportBusy(false)
    }
  }

  const submitSpec = async (): Promise<void> => {
    if (!detail) return
    const key = specForm.key.trim()
    const name = specForm.name.trim()
    const value = specForm.value.trim()
    if (!key || !name || !value) {
      toastError('属性代码、属性名称、属性值都要填')
      return
    }
    const ok = await runAction(
      () =>
        window.api.engineering.saveSpec({
          id: specForm.id ?? undefined,
          configurationId: detail.config.id,
          attributeKey: key,
          attributeName: name,
          attributeValue: value,
          unit: specForm.unit.trim() || undefined
        }),
      specForm.id ? '规格参数已修改，配置已升版' : '已添加规格参数，配置已升版'
    )
    if (ok) setSpecForm(EMPTY_SPEC)
  }

  const removeSpec = async (id: string, name: string): Promise<void> => {
    if (!detail) return
    const confirmed = await askConfirm({
      title: `删除规格参数「${name}」？`,
      description: '删除后配置会自动升版，旧版本保留可查。'
    })
    if (!confirmed) return
    await runAction(
      () => window.api.engineering.removeSpec({ id, configurationId: detail.config.id }),
      '规格参数已删除，配置已升版'
    )
  }

  // ---------- 派生数据 ----------
  const visibleConfigs = useMemo(() => {
    const text = keyword.trim().toLowerCase()
    return configs.filter((cfg) => {
      if (text) {
        const hay = `${cfg.modelCode} ${cfg.configurationCode} ${cfg.configurationName}`.toLowerCase()
        if (!hay.includes(text)) return false
      }
      if (categoryFilter !== 'all' && (cfg.productCategory ?? '') !== categoryFilter) return false
      if (statusFilter !== 'all' && cfg.status !== statusFilter) return false
      if (dataFilter !== 'all') {
        const live = statusMap[cfg.id]?.data
        if (live !== dataFilter) return false
      }
      return true
    })
  }, [configs, keyword, categoryFilter, statusFilter, dataFilter, statusMap])

  const selectedModelConfigs = useMemo(
    () => (selectedModelId ? configs.filter((item) => item.towerModelId === selectedModelId) : []),
    [configs, selectedModelId]
  )

  const issueCount = detail ? detail.issues.length : 0
  const missingQtyIssueCount = detail ? detail.issues.filter((issue) => issue.code === 'QTY_MISSING').length : 0
  const fileErrorMessage = fileSet?.issues.some((issue) => issue.level === 'error')

  // ---------- 表格列 ----------
  const listColumns: DataTableColumn<ConfigSummary>[] = [
    {
      key: 'modelCode',
      title: '型号',
      width: 88,
      className: 'whitespace-nowrap',
      render: (cfg) => <span className="font-medium text-primary">{cfg.modelCode}</span>
    },
    { key: 'configurationCode', title: '规格', width: 68, className: 'whitespace-nowrap', render: (cfg) => <span className="v4-mono">{cfg.configurationCode}</span> },
    {
      key: 'configurationName',
      title: '配置',
      render: (cfg) => (
        <div className="min-w-0">
          <div className="truncate text-primary" title={`${cfg.configurationName}（${cfg.configurationCode}）`}>
            {cfg.configurationName}
          </div>
          {cfg.currentRevisionCode ? <div className="text-[11px] text-tertiary">版本 {cfg.currentRevisionCode}</div> : null}
        </div>
      )
    },
    { key: 'dataStatus', title: '资料状态', width: 76, render: (cfg) => dataStatusBadge(statusMap[cfg.id]?.data) },
    { key: 'fileStatus', title: '文件状态', width: 76, render: (cfg) => fileStatusBadge(statusMap[cfg.id]?.file) },
    {
      key: 'updatedAt',
      title: '更新时间',
      width: 96,
      render: (cfg) => {
        const [date, time] = formatDateTime(cfg.updatedAt).split(' ')
        return (
          <div className="leading-4">
            <div className="whitespace-nowrap text-secondary">{date}</div>
            <div className="whitespace-nowrap text-[11px] text-tertiary">{time}</div>
          </div>
        )
      }
    }
  ]

  const specColumns: DataTableColumn<ConfigDetail['specs'][number]>[] = [
    { key: 'attributeKey', title: '属性代码', width: 130, render: (spec) => <span className="v4-mono">{spec.attributeKey}</span> },
    { key: 'attributeName', title: '属性名称', render: (spec) => spec.attributeName },
    { key: 'attributeValue', title: '属性值', render: (spec) => <span className="font-medium">{spec.attributeValue}</span> },
    { key: 'unit', title: '单位', width: 64, render: (spec) => spec.unit ?? '—' },
    {
      key: 'actions',
      title: '操作',
      width: 96,
      render: (spec) => (
        <span className="inline-flex items-center gap-3">
          <button
            type="button"
            className="v4-link"
            onClick={() =>
              setSpecForm({
                id: spec.id,
                key: spec.attributeKey,
                name: spec.attributeName,
                value: spec.attributeValue,
                unit: spec.unit ?? ''
              })
            }
          >
            编辑
          </button>
          <button type="button" className="v4-link v4-link-danger" onClick={() => void removeSpec(spec.id, spec.attributeName)}>
            删除
          </button>
        </span>
      )
    }
  ]

  const materialColumns: DataTableColumn<ConfigMaterial>[] = [
    {
      key: 'sort',
      title: '',
      width: 32,
      render: (row) => (
        <span
          draggable
          title="按住拖动调整顺序"
          className="inline-flex cursor-grab select-none items-center px-1 text-[13px] leading-none text-tertiary hover:text-primary active:cursor-grabbing"
          onDragStart={(event) => {
            event.stopPropagation()
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', row.id)
            setDraggingMaterialId(row.id)
          }}
          onDragEnd={() => {
            setDraggingMaterialId(null)
            setDragOverMaterialId(null)
          }}
        >
          ⋮⋮
        </span>
      )
    },
    { key: 'category', title: '分类', render: (row) => row.category },
    { key: 'spec', title: '规格', render: (row) => row.spec },
    { key: 'unit', title: '单位', width: 56, render: (row) => row.unit },
    {
      key: 'qtyPerTower',
      title: '单台用量',
      align: 'right',
      width: 84,
      render: (row) =>
        row.qtyPerTower === null ? (
          row.qtyBlankConfirmed ? (
            <span className="text-tertiary">留空</span>
          ) : (
            <span className="text-warning">未填</span>
          )
        ) : (
          row.qtyPerTower
        )
    },
    { key: 'note', title: '备注', render: (row) => <span className="text-secondary">{row.note ?? ''}</span> },
    {
      key: 'actions',
      title: '操作',
      width: 96,
      render: (row) => (
        <span className="inline-flex items-center gap-3">
          <button
            type="button"
            className="v4-link"
            onClick={() =>
              setMaterialForm({
                id: row.id,
                category: row.category,
                spec: row.spec,
                unit: row.unit,
                qty: row.qtyPerTower === null ? '' : String(row.qtyPerTower),
                confirmBlank: row.qtyBlankConfirmed,
                note: row.note ?? ''
              })
            }
          >
            编辑
          </button>
          <button type="button" className="v4-link v4-link-danger" onClick={() => void removeMaterial(row)}>
            删除
          </button>
        </span>
      )
    }
  ]

  const fileEntryColumns: DataTableColumn<FileSetDetail['entries'][number]>[] = [
    {
      key: 'fileRole',
      title: '角色',
      width: 104,
      render: (entry) => <span className="whitespace-nowrap text-secondary">{ROLE_LABELS[entry.fileRole] ?? entry.fileRole}</span>
    },
    {
      key: 'relativePath',
      title: '相对路径',
      render: (entry) => (
        <span className="block max-w-[220px] truncate font-mono text-[11.5px] text-primary" title={entry.absolutePath}>
          {entry.relativePath}
        </span>
      )
    },
    {
      key: 'fileSize',
      title: '大小',
      width: 72,
      render: (entry) => (
        <span className="whitespace-nowrap text-secondary">
          {entry.fileSize === null ? '' : `${Math.max(1, Math.round(entry.fileSize / 1024))} KB`}
        </span>
      )
    },
    {
      key: 'existsStatus',
      title: '状态',
      width: 72,
      render: (entry) =>
        entry.existsStatus === 'exists' ? <StatusBadge tone="success">存在</StatusBadge> : <StatusBadge tone="danger">丢失</StatusBadge>
    },
    {
      key: 'actions',
      title: '操作',
      width: 150,
      render: (entry) =>
        entry.existsStatus === 'exists' ? (
          <span className="inline-flex items-center gap-3">
            <button type="button" className="v4-link" onClick={() => void openFile(entry.absolutePath)}>
              打开
            </button>
            <button
              type="button"
              className="v4-link v4-link-muted"
              onClick={() => void openFolder(entry.absolutePath.replace(/[\\/][^\\/]+$/, ''))}
            >
              文件夹
            </button>
          </span>
        ) : (
          <span className="block max-w-[180px] truncate text-[11.5px] text-critical" title={entry.absolutePath}>
            {entry.absolutePath}
          </span>
        )
    }
  ]

  const revisionColumns: DataTableColumn<ConfigDetail['revisions'][number]>[] = [
    { key: 'revisionCode', title: '版本', width: 70, render: (rev) => <span className="font-semibold text-primary">{rev.revisionCode}</span> },
    {
      key: 'status',
      title: '状态',
      width: 76,
      render: (rev) =>
        rev.status === 'published' ? (
          <StatusBadge tone="success">当前</StatusBadge>
        ) : (
          <StatusBadge tone="neutral">{rev.status === 'obsolete' ? '历史' : rev.status}</StatusBadge>
        )
    },
    { key: 'createdAt', title: '生成时间', width: 132, render: (rev) => <span className="whitespace-nowrap text-secondary">{rev.createdAt.replace('T', ' ').slice(0, 16)}</span> },
    { key: 'note', title: '说明', render: (rev) => <span className="text-secondary">{rev.note ?? ''}</span> }
  ]

  const tabList: DetailTab[] = [
    { key: 'basic', label: '基本参数' },
    { key: 'materials', label: '单台用料' },
    { key: 'cad', label: 'CAD' },
    { key: 'inventor', label: 'Inventor' },
    { key: 'versions', label: '版本' }
  ]

  const bindingRowsForCad: Array<[keyof BindingForm, string, 'dir' | 'file']> = [
    ['sourceRoot', '原始资料根目录', 'dir'],
    ['cadDirectory', 'CAD 图纸目录', 'dir'],
    ['cadMainFile', 'CAD 主图（.dwg/.dxf）', 'file']
  ]
  const bindingRowsForInventor: Array<[keyof BindingForm, string, 'dir' | 'file']> = [
    ['inventorDirectory', 'Inventor 模型目录', 'dir'],
    ['inventorAssemblyFile', 'Inventor 装配主文件（.iam）', 'file']
  ]

  const renderBindingRow = ([field, label, mode]: [keyof BindingForm, string, 'dir' | 'file']): JSX.Element => (
    <div key={field} className="grid gap-1.5 md:grid-cols-[132px_minmax(0,1fr)_auto] md:items-center">
      <label className="text-[12px] text-secondary">{label}</label>
      <input
        className="v4-input"
        value={binding[field]}
        placeholder={mode === 'dir' ? '绝对路径，支持本地磁盘与网络共享（UNC）' : '文件绝对路径'}
        onChange={(event) => setBinding((prev) => ({ ...prev, [field]: event.target.value }))}
      />
      <div className="flex gap-1.5">
        <SecondaryButton size="sm" disabled={fileBusy} onClick={() => void pickBindingPath(field, mode)}>
          {mode === 'dir' ? '选择目录' : '选择文件'}
        </SecondaryButton>
        {binding[field].trim() ? (
          <SecondaryButton
            size="sm"
            onClick={() => void (mode === 'dir' ? openFolder(binding[field].trim()) : openFile(binding[field].trim()))}
          >
            打开
          </SecondaryButton>
        ) : null}
      </div>
    </div>
  )

  const renderBindingActions = (): JSX.Element => (
    <div className="flex flex-wrap items-center gap-2">
      <PrimaryButton size="sm" disabled={fileBusy} onClick={() => void saveBinding()}>
        保存绑定
      </PrimaryButton>
      <SecondaryButton size="sm" disabled={fileBusy} onClick={() => void scanFiles()}>
        {fileBusy ? '处理中…' : '扫描目录'}
      </SecondaryButton>
      <SecondaryButton size="sm" disabled={fileBusy} onClick={() => void checkFiles()}>
        检查文件状态
      </SecondaryButton>
      <span className="text-[11.5px] text-tertiary">
        {fileSet ? `已索引 ${fileSet.entries.filter((entry) => entry.existsStatus === 'exists').length} 个文件` : '尚未读取'}
        {fileErrorMessage ? ' · 有文件异常' : ''}
      </span>
    </div>
  )

  const renderFileIssues = (): JSX.Element | null => {
    if (!fileSet) return null
    if (fileSet.issues.length > 0) {
      return (
        <div className="mt-2 space-y-1.5">
          {fileSet.issues.map((issue, index) => (
            <div
              key={`${issue.code}-${index}`}
              className={issue.level === 'error' ? 'v4-notice v4-notice-error' : 'v4-notice v4-notice-warning'}
            >
              {issue.level === 'error' ? '错误：' : '提示：'}
              {issue.message}
            </div>
          ))}
        </div>
      )
    }
    if (fileSet.set) {
      return <div className="v4-notice v4-notice-success mt-2">工程文件已绑定，已索引的文件都存在</div>
    }
    return null
  }

  const renderEntries = (prefix: 'cad/' | 'inventor/'): JSX.Element | null => {
    if (!fileSet) return null
    const entries = fileSet.entries.filter((entry) => entry.relativePath.startsWith(prefix))
    if (entries.length === 0) return null
    return (
      <div className="mt-3">
        <div className="mb-1.5 text-[12px] text-secondary">已索引文件（{entries.length} 个）</div>
        <div className="overflow-hidden rounded-[10px] border border-line">
          <DataTable
            columns={fileEntryColumns}
            rows={entries}
            rowKey={(entry) => entry.id}
            density="compact"
            maxHeight={220}
            ariaLabel="工程文件索引"
          />
        </div>
      </div>
    )
  }

  const renderPathValue = (value: string | null, onOpen?: () => void): JSX.Element => (
    <div className="v4-path flex-1">
      <span className="v4-path-text" title={value ?? undefined}>
        {value ?? '未绑定'}
      </span>
      {value ? (
        <>
          <button type="button" className="v4-copy-btn" title="复制完整路径" onClick={() => void copyText(value)}>
            <Copy size={12} aria-hidden="true" />
            复制
          </button>
          {onOpen ? (
            <button type="button" className="v4-copy-btn" title="打开" onClick={onOpen}>
              <SquareArrowOutUpRight size={12} aria-hidden="true" />
              打开
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  )

  return (
    <PageContainer className="min-[1360px]:!px-6">
      <PageTitle title="工程资料库" description="集中管理冷却塔型号、配置、用料及工程文件。" />

      {/* 工具条 */}
      <div className="v4-card">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <SearchInput
            className="w-[260px]"
            value={keyword}
            onChange={setKeyword}
            placeholder="搜索型号 / 规格 / 配置"
            aria-label="搜索资料"
          />
          <SelectInput
            className="w-[116px]"
            value={categoryFilter}
            onChange={setCategoryFilter}
            options={[
              { value: 'all', label: '全部类别' },
              { value: 'closed', label: '闭式' },
              { value: 'open', label: '开式' }
            ]}
          />
          <SelectInput
            className="w-[112px]"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'active', label: '启用' },
              { value: 'disabled', label: '停用' }
            ]}
          />
          <SelectInput
            className="w-[124px]"
            value={dataFilter}
            onChange={setDataFilter}
            options={[
              { value: 'all', label: '全部资料状态' },
              { value: 'complete', label: '完整' },
              { value: 'incomplete', label: '待补全' },
              { value: 'error', label: '有错误' }
            ]}
          />
          <div className="ml-auto">
            <SecondaryButton icon={<RefreshCw size={14} aria-hidden="true" />} loading={refreshing} onClick={() => void refreshIndex()}>
              刷新索引
            </SecondaryButton>
          </div>
        </div>
      </div>

      {loading ? (
        <InfoCard>
          <div className="text-[13px] text-secondary">正在加载塔型与配置…</div>
        </InfoCard>
      ) : (
        <div className="grid items-start gap-5 min-[1360px]:grid-cols-[168px_minmax(0,1fr)_336px] 2xl:grid-cols-[220px_minmax(0,1fr)_420px]">
          {/* 左：产品型号与配置树 */}
          <aside className="v4-card min-[1360px]:sticky min-[1360px]:top-0">
            <div className="flex items-center justify-between px-4 pb-2 pt-3">
              <span className="v4-subhead">产品型号</span>
              <SecondaryButton size="sm" onClick={() => setModelModalOpen(true)}>
                + 新建
              </SecondaryButton>
            </div>
            <div className="max-h-[520px] overflow-y-auto px-2 pb-2">
              {models.length === 0 ? (
                <div className="px-2 py-6 text-center text-[12px] text-tertiary">还没有塔型，点「+ 新建」建档</div>
              ) : (
                <div className="space-y-0.5">
                  {models.map((model) => {
                    const active = model.id === selectedModelId
                    const expanded = active
                    return (
                      <div key={model.id}>
                        <button
                          type="button"
                          onClick={() => selectModel(model.id)}
                          className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors ${
                            active ? 'bg-brand-soft font-medium text-brand' : 'text-secondary hover:bg-surface2 hover:text-primary'
                          }`}
                        >
                          {expanded ? (
                            <ChevronDown size={14} aria-hidden="true" className="shrink-0" />
                          ) : (
                            <ChevronRight size={14} aria-hidden="true" className="shrink-0" />
                          )}
                          <span className="min-w-0 flex-1 truncate">{model.modelCode}</span>
                          <span className="shrink-0 text-[11px] text-tertiary">{model.configCount}</span>
                        </button>
                        {expanded ? (
                          <div className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-line pl-1.5">
                            {selectedModelConfigs.length === 0 ? (
                              <div className="px-2 py-1 text-[11.5px] text-tertiary">还没有配置</div>
                            ) : (
                              selectedModelConfigs.map((cfg) => {
                                const cfgActive = cfg.id === selectedConfigId
                                return (
                                  <button
                                    key={cfg.id}
                                    type="button"
                                    onClick={() => selectConfig(cfg.id)}
                                    title={`${cfg.configurationName}（${cfg.configurationCode}）`}
                                    className={`flex w-full items-center justify-between gap-1 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                                      cfgActive ? 'bg-brand-soft font-medium text-brand' : 'text-secondary hover:bg-surface2 hover:text-primary'
                                    }`}
                                  >
                                    <span className="min-w-0 truncate">{cfg.configurationName}</span>
                                    <span className="shrink-0 text-[10.5px] text-tertiary">{cfg.currentRevisionCode ?? ''}</span>
                                  </button>
                                )
                              })
                            )}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            {selectedModelId ? (
              <div className="border-t border-line px-4 py-2.5">
                {(() => {
                  const model = models.find((item) => item.id === selectedModelId)
                  if (!model) return null
                  return (
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-tertiary">
                      <span className="min-w-0 truncate">当前塔型：{model.modelCode}</span>
                      <span className="flex shrink-0 items-center gap-2.5">
                        <button type="button" className="v4-link text-[11.5px]" onClick={openCreateConfig}>
                          新建配置
                        </button>
                        <button type="button" className="v4-link v4-link-danger text-[11.5px]" onClick={() => void removeModelRow(model)}>
                          删除塔型
                        </button>
                      </span>
                    </div>
                  )
                })()}
              </div>
            ) : null}
          </aside>

          {/* 中：资料列表 */}
          <InfoCard padding="none" className="min-w-0 overflow-hidden">
            <DataTable
              columns={listColumns}
              rows={visibleConfigs}
              rowKey={(cfg) => cfg.id}
              selectedKey={selectedConfigId}
              onRowClick={(cfg) => selectConfig(cfg.id)}
              ariaLabel="资料列表"
              density="compact"
              className="table-fixed"
              maxHeight={620}
              empty={
                <EmptyState
                  title={configs.length === 0 ? '还没有配置' : '没有符合条件的配置'}
                  description={configs.length === 0 ? '先在左侧新建塔型，再新建配置并录入规格参数与单台用料。' : '换个关键词或清空筛选条件再试。'}
                />
              }
              footer={
                <>
                  <span>
                    共 {visibleConfigs.length} 套配置{visibleConfigs.length !== configs.length ? `（全部 ${configs.length} 套）` : ''}
                  </span>
                  <span>点某一行，在右侧查看基本参数、单台用料与工程文件</span>
                </>
              }
            />
          </InfoCard>

          {/* 右：详情面板 */}
          {detail ? (
            <DetailPanel
              className="min-[1360px]:sticky min-[1360px]:top-0 min-[1360px]:max-h-[calc(100vh_-_120px)]"
              title={detail.config.configurationName}
              subtitle={`${detail.config.modelCode} · 规格 ${detail.config.configurationCode}${
                detail.config.currentRevisionCode ? ` · 当前版本 ${detail.config.currentRevisionCode}` : ''
              }`}
              badge={
                <>
                  <StatusBadge tone={detail.config.status === 'active' ? 'success' : 'neutral'}>
                    {statusLabel(detail.config.status)}
                  </StatusBadge>
                  {detail.config.productCategory ? (
                    <StatusBadge tone="brand">{CATEGORY_LABELS[detail.config.productCategory] ?? detail.config.productCategory}</StatusBadge>
                  ) : null}
                </>
              }
              actions={
                <>
                  <SecondaryButton size="sm" onClick={openEditConfig}>
                    编辑
                  </SecondaryButton>
                  <SecondaryButton size="sm" onClick={openCopyConfig}>
                    复制
                  </SecondaryButton>
                  <SecondaryButton size="sm" onClick={() => void toggleConfigStatus()}>
                    {detail.config.status === 'active' ? '停用' : '启用'}
                  </SecondaryButton>
                  <button type="button" className="v4-link v4-link-danger text-[12px]" onClick={() => void removeConfigRow(detail.config)}>
                    删除
                  </button>
                </>
              }
              tabs={tabList}
              activeTab={activeTab}
              onTabChange={(key) => setActiveTab(key as DetailTabKey)}
            >
              {/* 基本参数 */}
              {activeTab === 'basic' ? (
                <div className="space-y-4">
                  {detail.config.description ? (
                    <div className="text-[12.5px] text-secondary">{detail.config.description}</div>
                  ) : null}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12.5px]">
                    <div>
                      <div className="text-[11.5px] text-tertiary">产品型号</div>
                      <div className="mt-0.5 text-primary">{detail.config.modelCode}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] text-tertiary">规格 / 配置编码</div>
                      <div className="mt-0.5 font-mono text-primary">{detail.config.configurationCode}</div>
                    </div>
                    <div>
                      <div className="text-[11.5px] text-tertiary">产品类别</div>
                      <div className="mt-0.5 text-primary">
                        {detail.config.productCategory ? CATEGORY_LABELS[detail.config.productCategory] ?? detail.config.productCategory : '未填'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11.5px] text-tertiary">最近更新</div>
                      <div className="mt-0.5 text-primary">{formatDateTime(detail.config.updatedAt)}</div>
                    </div>
                  </div>

                  {/* 完整性检查 */}
                  {issueCount === 0 ? (
                    <div className="v4-notice v4-notice-success">配置完整：规格参数和单台用料都已维护。</div>
                  ) : (
                    <div className={detail.issues.some((issue) => issue.level === 'error') ? 'v4-notice v4-notice-error' : 'v4-notice v4-notice-warning'}>
                      <ul className="space-y-0.5">
                        {detail.issues.map((issue, index) => (
                          <li key={`${issue.code}-${index}`}>
                            {issue.level === 'error' ? '【错误】' : '【提醒】'}
                            {issue.message}
                          </li>
                        ))}
                      </ul>
                      {missingQtyIssueCount > 0 ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <span>这 {missingQtyIssueCount} 行数量客户确认就留空？确认后不再报「单台用量为空」。</span>
                          <SecondaryButton size="sm" disabled={busy} onClick={() => void confirmBlankQty()}>
                            客户确认数量留空
                          </SecondaryButton>
                        </div>
                      ) : null}
                    </div>
                  )}

                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="v4-subhead">规格参数（{detail.specs.length}）</span>
                    </div>
                    {detail.specs.length === 0 ? (
                      <div className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-[12px] text-tertiary">
                        还没有规格参数，用下面的表单添加
                      </div>
                    ) : (
                      <div className="overflow-hidden rounded-[10px] border border-line">
                        <DataTable
                          columns={specColumns}
                          rows={detail.specs}
                          rowKey={(spec) => spec.id}
                          density="compact"
                          ariaLabel="规格参数"
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-[10px] border border-dashed border-line p-3">
                    <div className="mb-2 text-[12px] font-medium text-secondary">
                      {specForm.id ? '编辑规格参数' : '新增规格参数'}
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <label className="v4-label">属性代码</label>
                        <input
                          className="v4-input"
                          value={specForm.key}
                          placeholder="如 cooling_capacity"
                          onChange={(event) => setSpecForm({ ...specForm, key: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">属性名称</label>
                        <input
                          className="v4-input"
                          value={specForm.name}
                          placeholder="如 名义冷却水量"
                          onChange={(event) => setSpecForm({ ...specForm, name: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">属性值</label>
                        <input
                          className="v4-input"
                          value={specForm.value}
                          placeholder="如 100"
                          onChange={(event) => setSpecForm({ ...specForm, value: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">单位</label>
                        <input
                          className="v4-input"
                          value={specForm.unit}
                          placeholder="如 m³/h"
                          onChange={(event) => setSpecForm({ ...specForm, unit: event.target.value })}
                        />
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <PrimaryButton size="sm" onClick={() => void submitSpec()}>
                        {specForm.id ? '保存修改' : '添加参数'}
                      </PrimaryButton>
                      {specForm.id ? (
                        <SecondaryButton size="sm" onClick={() => setSpecForm(EMPTY_SPEC)}>
                          取消
                        </SecondaryButton>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* 单台用料 */}
              {activeTab === 'materials' ? (
                <div
                  className={`space-y-3 rounded-[10px] transition-colors ${
                    materialDragOver ? 'ring-2 ring-brand/40' : ''
                  }`}
                  onDragOver={onMaterialDragOver}
                  onDragLeave={onMaterialDragLeave}
                  onDrop={onMaterialDrop}
                >
                  <div className="text-[11.5px] text-secondary">
                    {materialImportBusy
                      ? '正在识别拖入的文件…'
                      : materialDragOver
                        ? '松开鼠标，自动识别这份 Excel 的用料'
                        : '把采购清单 / 订单配置表 Excel 拖到这块区域自动识别；拖每行左侧 ⋮⋮ 调整顺序'}
                  </div>

                  {detail.materials.length === 0 ? (
                    <div className="rounded-[10px] border border-dashed border-line px-3 py-4 text-center text-[12px] text-tertiary">
                      还没有单台用料，用下面的表单添加，或把 Excel 拖进来
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-[10px] border border-line">
                      <DataTable
                        columns={materialColumns}
                        rows={detail.materials}
                        rowKey={(row) => row.id}
                        density="compact"
                        maxHeight={320}
                        ariaLabel="单台用料"
                        rowProps={(row): DataTableRowProps => ({
                          'data-dragover': dragOverMaterialId === row.id ? 'true' : undefined,
                          style: draggingMaterialId === row.id ? { opacity: 0.5 } : undefined,
                          onDragOver: (event) => {
                            if (!draggingMaterialId || draggingMaterialId === row.id) return
                            event.preventDefault()
                            event.stopPropagation()
                            event.dataTransfer.dropEffect = 'move'
                            if (dragOverMaterialId !== row.id) setDragOverMaterialId(row.id)
                          },
                          onDragLeave: () => {
                            if (dragOverMaterialId === row.id) setDragOverMaterialId(null)
                          },
                          onDrop: (event) => {
                            if (!draggingMaterialId) return
                            event.preventDefault()
                            event.stopPropagation()
                            const fromId = draggingMaterialId
                            setDraggingMaterialId(null)
                            setDragOverMaterialId(null)
                            void reorderMaterials(fromId, row.id)
                          }
                        })}
                      />
                    </div>
                  )}

                  <div className="rounded-[10px] border border-dashed border-line p-3">
                    <div className="mb-2 text-[12px] font-medium text-secondary">
                      {materialForm.id ? '编辑物料' : '新增物料'}
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <label className="v4-label">分类</label>
                        <input
                          className="v4-input"
                          value={materialForm.category}
                          placeholder="如 冷却器"
                          onChange={(event) => setMaterialForm({ ...materialForm, category: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">规格</label>
                        <input
                          className="v4-input"
                          value={materialForm.spec}
                          placeholder="如 6×L-100"
                          onChange={(event) => setMaterialForm({ ...materialForm, spec: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">单位</label>
                        <input
                          className="v4-input"
                          value={materialForm.unit}
                          placeholder="如 台"
                          onChange={(event) => setMaterialForm({ ...materialForm, unit: event.target.value })}
                        />
                      </div>
                      <div>
                        <label className="v4-label">单台用量</label>
                        <input
                          className="v4-input"
                          value={materialForm.qty}
                          placeholder="可留空"
                          onChange={(event) => setMaterialForm({ ...materialForm, qty: event.target.value })}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="v4-label">备注（可空）</label>
                        <input
                          className="v4-input"
                          value={materialForm.note}
                          onChange={(event) => setMaterialForm({ ...materialForm, note: event.target.value })}
                        />
                      </div>
                    </div>
                    {materialForm.qty.trim() === '' ? (
                      <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11.5px] text-secondary">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={materialForm.confirmBlank}
                          onChange={(event) => setMaterialForm({ ...materialForm, confirmBlank: event.target.checked })}
                        />
                        客户已确认这行数量就留空（不再报「单台用量为空」）
                      </label>
                    ) : null}
                    <div className="mt-3 flex gap-2">
                      <PrimaryButton size="sm" onClick={() => void submitMaterial()}>
                        {materialForm.id ? '保存修改' : '添加物料'}
                      </PrimaryButton>
                      {materialForm.id ? (
                        <SecondaryButton size="sm" onClick={() => setMaterialForm(EMPTY_MATERIAL)}>
                          取消
                        </SecondaryButton>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* CAD 文件 */}
              {activeTab === 'cad' ? (
                <div className="space-y-3">
                  <div className="space-y-2 text-[12.5px]">
                    <div className="flex items-center gap-2">
                      <span className="w-[132px] shrink-0 text-[12px] text-secondary">CAD 图纸目录</span>
                      {renderPathValue(fileSet?.set?.cadDirectory ?? null, fileSet?.set?.cadDirectory ? () => void openFolder(fileSet.set!.cadDirectory!) : undefined)}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-[132px] shrink-0 text-[12px] text-secondary">CAD 主图</span>
                      {renderPathValue(fileSet?.set?.cadMainFile ?? null, fileSet?.set?.cadMainFile ? () => void openFile(fileSet.set!.cadMainFile!) : undefined)}
                    </div>
                  </div>
                  <div className="border-t border-line pt-3">
                    <div className="space-y-2">{bindingRowsForCad.map(renderBindingRow)}</div>
                    <div className="mt-3">{renderBindingActions()}</div>
                    {renderFileIssues()}
                  </div>
                  {renderEntries('cad/')}
                  <div className="text-[11.5px] text-tertiary">只读引用原始文件，不复制、不移动、不重命名、不修改。</div>
                </div>
              ) : null}

              {/* Inventor 文件 */}
              {activeTab === 'inventor' ? (
                <div className="space-y-3">
                  <div className="space-y-2 text-[12.5px]">
                    <div className="flex items-center gap-2">
                      <span className="w-[132px] shrink-0 text-[12px] text-secondary">Inventor 模型目录</span>
                      {renderPathValue(
                        fileSet?.set?.inventorDirectory ?? null,
                        fileSet?.set?.inventorDirectory ? () => void openFolder(fileSet.set!.inventorDirectory!) : undefined
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-[132px] shrink-0 text-[12px] text-secondary">装配主文件</span>
                      {renderPathValue(
                        fileSet?.set?.inventorAssemblyFile ?? null,
                        fileSet?.set?.inventorAssemblyFile ? () => void openFile(fileSet.set!.inventorAssemblyFile!) : undefined
                      )}
                    </div>
                  </div>
                  <div className="border-t border-line pt-3">
                    <div className="space-y-2">{bindingRowsForInventor.map(renderBindingRow)}</div>
                    <div className="mt-3">{renderBindingActions()}</div>
                    {renderFileIssues()}
                  </div>
                  {renderEntries('inventor/')}
                  <div className="text-[11.5px] text-tertiary">只读引用原始文件，不复制、不移动、不重命名、不修改。</div>
                </div>
              ) : null}

              {/* 版本 */}
              {activeTab === 'versions' ? (
                <div className="space-y-2">
                  <div className="text-[11.5px] text-secondary">配置每次有效改动自动升版，旧版本保留可查（published = 当前，obsolete = 历史）。</div>
                  {detail.revisions.length === 0 ? (
                    <div className="text-[12px] text-tertiary">还没有版本记录</div>
                  ) : (
                    <div className="overflow-hidden rounded-[10px] border border-line">
                      <DataTable
                        columns={revisionColumns}
                        rows={detail.revisions}
                        rowKey={(rev) => rev.id}
                        density="compact"
                        ariaLabel="配置版本"
                      />
                    </div>
                  )}
                </div>
              ) : null}
            </DetailPanel>
          ) : (
            <InfoCard className="min-[1360px]:sticky min-[1360px]:top-0">
              <EmptyState title="还没有选中配置" description="从左侧选择型号或从列表选择配置，查看基本参数、单台用料与工程文件。" />
            </InfoCard>
          )}
        </div>
      )}

      {/* 新建塔型 */}
      <Modal
        open={modelModalOpen}
        title="新建塔型"
        width={420}
        onClose={() => setModelModalOpen(false)}
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setModelModalOpen(false)}>取消</SecondaryButton>
            <PrimaryButton loading={busy} onClick={() => void submitModel()}>
              保存
            </PrimaryButton>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="v4-label">塔型名称</label>
            <input
              className="v4-input"
              autoFocus
              value={modelForm.code}
              placeholder="如 KBL-100T / 100K"
              onChange={(event) => setModelForm({ ...modelForm, code: event.target.value })}
            />
          </div>
          <div>
            <label className="v4-label">备注（可空）</label>
            <input
              className="v4-input"
              value={modelForm.note}
              onChange={(event) => setModelForm({ ...modelForm, note: event.target.value })}
            />
          </div>
        </div>
      </Modal>

      {/* 新建 / 复制 / 编辑配置 */}
      <Modal
        open={configModal !== null}
        title={configModal?.mode === 'create' ? '新建配置' : configModal?.mode === 'copy' ? '复制为新配置' : '编辑配置'}
        width={480}
        onClose={() => setConfigModal(null)}
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setConfigModal(null)}>取消</SecondaryButton>
            <PrimaryButton loading={busy} onClick={() => void submitConfig()}>
              保存
            </PrimaryButton>
          </div>
        }
      >
        {configModal ? (
          <div className="space-y-3">
            <div>
              <label className="v4-label">配置编码</label>
              <input
                className="v4-input"
                autoFocus={configModal.mode !== 'edit'}
                disabled={configModal.mode === 'edit'}
                value={configModal.code}
                placeholder="如 KBL-100T-STD"
                onChange={(event) => setConfigModal({ ...configModal, code: event.target.value })}
              />
            </div>
            <div>
              <label className="v4-label">配置名称</label>
              <input
                className="v4-input"
                autoFocus={configModal.mode === 'edit'}
                value={configModal.name}
                placeholder="如 标准配置"
                onChange={(event) => setConfigModal({ ...configModal, name: event.target.value })}
              />
            </div>
            {configModal.mode !== 'copy' ? (
              <>
                <SelectInput
                  label="产品类别"
                  value={configModal.category}
                  onChange={(value) => setConfigModal({ ...configModal, category: value })}
                  options={CATEGORY_OPTIONS}
                />
                <div>
                  <label className="v4-label">说明（可空）</label>
                  <input
                    className="v4-input"
                    value={configModal.description}
                    onChange={(event) => setConfigModal({ ...configModal, description: event.target.value })}
                  />
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* 拖入采购清单 Excel 的识别预览 */}
      <MaterialImportModal
        preview={materialImport}
        currentModelCode={detail?.config.modelCode ?? ''}
        existingCount={detail?.materials.length ?? 0}
        busy={materialImportBusy}
        showBlankConfirm
        onCancel={() => setMaterialImport(null)}
        onConfirm={(rows, mode) => void confirmMaterialImport(rows, mode)}
      />
    </PageContainer>
  )
}