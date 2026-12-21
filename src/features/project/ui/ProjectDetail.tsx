import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { Drawing, Project, PurchaseOrder } from '@shared/types'
import AttachmentList from '@features/project/ui/AttachmentList'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { PageTemplate } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime, PROJECT_STATUS_BADGE, PURCHASE_STATUS_BADGE } from '@renderer/utils/format'
import { formatTowerGroups } from '@shared/towerGroups'
import ProjectProductionPanel from '@features/production/ui/ProjectProductionPanel'

type TabKey = 'docs' | 'drawings' | 'misc' | 'parts' | 'cut' | 'bom' | 'assembly'

interface TabItem {
  key: TabKey
  label: string
}

const TABS: TabItem[] = [
  { key: 'docs', label: '合同与方案' },
  { key: 'drawings', label: '图纸' },
  { key: 'misc', label: '其它文件' },
  { key: 'parts', label: '板件' },
  { key: 'cut', label: '切割' },
  { key: 'bom', label: '采购' },
  { key: 'assembly', label: '装配' }
]


interface DrawingForm {
  drawingNo: string
  name: string
  rev: string
}

const EMPTY_DRAWING_FORM: DrawingForm = { drawingNo: '', name: '', rev: '' }

export default function ProjectDetail(): JSX.Element {
  const params = useParams()
  const projectId = params.id ?? ''

  const [project, setProject] = useState<Project | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<TabKey>('docs')
  const [drawings, setDrawings] = useState<Drawing[]>([])
  const [drawingFormOpen, setDrawingFormOpen] = useState(false)
  const [drawingForm, setDrawingForm] = useState<DrawingForm>(EMPTY_DRAWING_FORM)
  const [editingDrawing, setEditingDrawing] = useState<Drawing | null>(null)
  const [drawingBusy, setDrawingBusy] = useState(false)
  const [removingDrawing, setRemovingDrawing] = useState<Drawing | null>(null)
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [favoriteActive, setFavoriteActive] = useState(false)

  useEffect(() => {
    if (!project) return
    let cancelled = false
    void window.api.business.favorites.recordRecent({
      entityType: 'project',
      entityId: project.id,
      title: `${project.code} ${project.name}`,
      route: `/projects/${project.id}`
    })
    window.api.business.favorites
      .list()
      .then((response) => {
        if (!cancelled && response.ok) {
          setFavoriteActive(response.data.some((item) => item.entityType === 'project' && item.entityId === project.id))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [project])

  const toggleFavorite = async (): Promise<void> => {
    if (!project) return
    const response = await window.api.business.favorites.toggle({
      entityType: 'project',
      entityId: project.id,
      title: `${project.code} ${project.name}`,
      route: `/projects/${project.id}`
    })
    if (response.ok) {
      setFavoriteActive(response.data.active)
      toastSuccess(response.data.active ? '已加入收藏' : '已取消收藏')
    } else {
      toastError(response.error)
    }
  }

  const loadProject = useCallback(async (): Promise<void> => {
    if (!projectId) return
    setLoading(true)
    const result = await window.api.project.get(projectId)
    setLoading(false)
    if (!result.ok) {
      toastError(result.error)
      setProject(null)
      return
    }
    setProject(result.data)
  }, [projectId])

  const loadDrawings = useCallback(async (): Promise<void> => {
    if (!projectId) return
    const result = await window.api.drawing.list(projectId)
    if (result.ok) {
      setDrawings(result.data)
      return
    }
    toastError(result.error)
  }, [projectId])

  useEffect(() => {
    void loadProject()
    void loadDrawings()
  }, [loadProject, loadDrawings])

  const loadOrders = useCallback(async (): Promise<void> => {
    if (!projectId) return
    setOrdersLoading(true)
    const result = await window.api.purchase.list()
    setOrdersLoading(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setOrders(result.data.filter((order) => order.projectId === projectId))
  }, [projectId])

  useEffect(() => {
    if (tab === 'bom') void loadOrders()
  }, [tab, loadOrders])

  const openRootDir = async (): Promise<void> => {
    if (!project?.rootDir) {
      toastError('该项目没有资料目录')
      return
    }
    const result = await window.api.app.openPath(project.rootDir)
    if (!result.ok) toastError(result.error)
  }

  const openDrawingForm = (drawing: Drawing | null): void => {
    setEditingDrawing(drawing)
    setDrawingForm(
      drawing ? { drawingNo: drawing.drawingNo, name: drawing.name ?? '', rev: drawing.rev ?? '' } : EMPTY_DRAWING_FORM
    )
    setDrawingFormOpen(true)
  }

  const submitDrawing = async (): Promise<void> => {
    if (drawingForm.drawingNo.trim().length === 0) {
      toastError('请填写图纸编号')
      return
    }
    setDrawingBusy(true)
    const result = editingDrawing
      ? await window.api.drawing.update({
          id: editingDrawing.id,
          patch: { name: drawingForm.name, rev: drawingForm.rev }
        })
      : await window.api.drawing.create({
          projectId,
          drawingNo: drawingForm.drawingNo,
          name: drawingForm.name,
          rev: drawingForm.rev
        })
    setDrawingBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(editingDrawing ? '图纸已更新' : `已登记图号 ${result.data.drawingNo}`)
    setDrawingFormOpen(false)
    await loadDrawings()
  }

  const confirmRemoveDrawing = async (): Promise<void> => {
    if (!removingDrawing) return
    setDrawingBusy(true)
    const result = await window.api.drawing.remove(removingDrawing.id)
    setDrawingBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`图号 ${removingDrawing.drawingNo} 的登记已删除（文件不动）`)
    setRemovingDrawing(null)
    await loadDrawings()
  }

  if (loading) {
    return <div className="text-[13px] text-slate-500">加载项目…</div>
  }

  if (!project) {
    return (
      <div className="card">
        <EmptyState
          title="项目不存在或已删除"
          description="可能项目已被软删除，回项目台账看看。"
          action={
            <Link to="/projects" className="btn">
              返回项目台账
            </Link>
          }
        />
      </div>
    )
  }

  return (
    <PageTemplate
      variant="detail"
      eyebrow="PROJECT DETAIL"
      title={project.name}
      badge={
        <span className={`rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[project.status]}`}>
          {project.status}
        </span>
      }
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Link to="/projects" className="text-brand hover:underline">
            ← 项目台账
          </Link>
          <span className="font-mono text-tertiary">{project.code}</span>
        </span>
      }
      meta={
        <>
          <span>客户：{project.customer ?? '—'}</span>
          <span>合同号：{project.contractNo ?? '—'}</span>
          <span>塔型：{formatTowerGroups(project.towerGroups, project.towerType)}</span>
          <span className="truncate" title={project.rootDir ?? ''}>
            目录：{project.rootDir ?? '—'}
          </span>
        </>
      }
      actions={
        <>
          <button
            type="button"
            className={favoriteActive ? 'btn border-warning/50 text-warning' : 'btn'}
            title="收藏当前项目，方便首页最近访问与收藏快速打开"
            onClick={() => void toggleFavorite()}
          >
            {favoriteActive ? '★ 已收藏' : '☆ 收藏'}
          </button>
          <button type="button" className="btn" onClick={() => void openRootDir()}>
            打开项目目录
          </button>
          <button type="button" className="btn" onClick={() => void loadProject()}>
            刷新
          </button>
        </>
      }
    >

      <div className="tech-panel grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-4">
        {[
          { label: '客户', value: project.customer ?? '未填写', icon: '客户档案' },
          { label: '合同号', value: project.contractNo ?? '未填写', icon: '合同编号' },
          { label: '塔型', value: formatTowerGroups(project.towerGroups, project.towerType) || '未填写', icon: '设备型号' },
          { label: '最近更新', value: formatDateTime(project.updatedAt), icon: '台账记录' }
        ].map((item) => (
          <div key={item.label} className="rounded-ctl border border-line bg-app-elevated/60 px-3 py-2">
            <div className="text-[10.5px] font-medium tracking-[0.1em] text-tertiary">{item.label}</div>
            <div className="mt-1 truncate text-[12.5px] font-medium text-primary" title={String(item.value)}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      <div className="tech-panel overflow-hidden">
        <div className="flex h-10 items-stretch overflow-x-auto border-b border-line bg-surface1/70">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`relative shrink-0 border-b-2 px-4 text-[13px] transition-colors ${
                tab === item.key
                  ? 'border-brand bg-brand/10 font-medium text-brand'
                  : 'border-transparent text-secondary hover:bg-surface2 hover:text-primary'
              }`}
              onClick={() => setTab(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {tab === 'docs' ? <AttachmentList projectId={project.id} categories={['contract', 'scheme']} /> : null}

          {tab === 'drawings' ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-slate-500">登记图纸编号与版本，文件在下方“三维图纸”里维护</span>
                <button type="button" className="btn-primary" onClick={() => openDrawingForm(null)}>
                  + 登记图纸
                </button>
              </div>

              {drawings.length === 0 ? (
                <div className="border border-line">
                  <EmptyState
                    title="还没有登记图纸"
                    description="按图号登记，同一项目内图号不可重复；登记后可继续上传对应的三维图纸文件。"
                  />
                </div>
              ) : (
                <div className="border border-line">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="th w-[180px]">图号</th>
                        <th className="th">名称</th>
                        <th className="th w-[90px]">版本</th>
                        <th className="th w-[130px]">登记时间</th>
                        <th className="th w-[110px]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drawings.map((drawing) => (
                        <tr key={drawing.id} className="h-9 even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                          <td className="td font-mono text-slate-800">{drawing.drawingNo}</td>
                          <td className="td">{drawing.name ?? '—'}</td>
                          <td className="td">{drawing.rev ?? '—'}</td>
                          <td className="td text-slate-500">{formatDateTime(drawing.createdAt)}</td>
                          <td className="td">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                className="text-brand hover:underline"
                                onClick={() => openDrawingForm(drawing)}
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                className="text-[#b1352a] hover:underline"
                                onClick={() => setRemovingDrawing(drawing)}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <AttachmentList projectId={project.id} categories={['drawing3d', 'cad']} />
            </div>
          ) : null}

          {tab === 'misc' ? <AttachmentList projectId={project.id} categories={['excel', 'photo', 'other']} /> : null}

          {tab === 'bom' ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-slate-500">
                  {ordersLoading ? '正在读采购单…' : `本项目关联采购单 ${orders.length} 张`}
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" className="btn" onClick={() => void loadOrders()}>
                    刷新
                  </button>
                  <Link to={`/purchase?projectId=${project.id}`} className="btn-primary">
                    + 新建采购单
                  </Link>
                </div>
              </div>

              {orders.length === 0 ? (
                <div className="border border-line">
                  <EmptyState
                    title="还没有关联采购单"
                    description="点右上「新建采购单」会带着本项目进入采购页；也可以去采购页把已有订单关联到本项目。"
                  />
                </div>
              ) : (
                <div className="border border-line">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="th w-[170px]">采购单号</th>
                        <th className="th w-[130px]">塔型</th>
                        <th className="th">单位</th>
                        <th className="th w-[70px] text-center">台数</th>
                        <th className="th w-[70px] text-center">明细</th>
                        <th className="th w-[80px]">状态</th>
                        <th className="th w-[135px]">更新时间</th>
                        <th className="th w-[80px]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map((order) => (
                        <tr key={order.id} className="h-9 even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                          <td className="td font-mono text-slate-700">{order.code}</td>
                          <td className="td">{order.model}</td>
                          <td className="td truncate text-slate-600" title={order.customer ?? ''}>
                            {order.customer ?? '—'}
                          </td>
                          <td className="td text-center tabular-nums">{order.towerQty}</td>
                          <td className="td text-center tabular-nums">{order.itemCount}</td>
                          <td className="td">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[order.status].className}`}
                            >
                              {PURCHASE_STATUS_BADGE[order.status].label}
                            </span>
                          </td>
                          <td className="td whitespace-nowrap text-slate-500">{formatDateTime(order.updatedAt)}</td>
                          <td className="td">
                            <Link to={`/purchase?orderId=${order.id}`} className="text-brand hover:underline">
                              打开
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {tab === 'parts' || tab === 'cut' || tab === 'assembly' ? (
            <ProjectProductionPanel projectId={project.id} />
          ) : null}
        </div>
      </div>

      <Modal
        open={drawingFormOpen}
        title={editingDrawing ? `编辑图纸 ${editingDrawing.drawingNo}` : '登记图纸'}
        onClose={() => {
          if (!drawingBusy) setDrawingFormOpen(false)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={drawingBusy} onClick={() => setDrawingFormOpen(false)}>
              取消
            </button>
            <button type="button" className="btn-primary" disabled={drawingBusy} onClick={() => void submitDrawing()}>
              {drawingBusy ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <div>
            <label className="label">
              图号 <span className="text-[#b1352a]">*</span>
            </label>
            <input
              className="input font-mono disabled:bg-[#f5f6f8] disabled:text-slate-500"
              placeholder="如 T-2025-001"
              value={drawingForm.drawingNo}
              disabled={editingDrawing !== null}
              onChange={(event) => setDrawingForm((previous) => ({ ...previous, drawingNo: event.target.value }))}
            />
            <div className="mt-1 text-[11px] text-slate-400">
              {editingDrawing ? '图号是唯一标识，不可修改' : '同一项目内图号不可重复'}
            </div>
          </div>
          <div>
            <label className="label">版本</label>
            <input
              className="input"
              placeholder="如 A / B2"
              value={drawingForm.rev}
              onChange={(event) => setDrawingForm((previous) => ({ ...previous, rev: event.target.value }))}
            />
          </div>
          <div className="col-span-2">
            <label className="label">名称</label>
            <input
              className="input"
              placeholder="如 塔体外壳展开图"
              value={drawingForm.name}
              onChange={(event) => setDrawingForm((previous) => ({ ...previous, name: event.target.value }))}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={removingDrawing !== null}
        title="删除图纸登记"
        width={440}
        onClose={() => {
          if (!drawingBusy) setRemovingDrawing(null)
        }}
        footer={
          <>
            <button type="button" className="btn" disabled={drawingBusy} onClick={() => setRemovingDrawing(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={drawingBusy}
              onClick={() => void confirmRemoveDrawing()}
            >
              {drawingBusy ? '删除中…' : '确认删除'}
            </button>
          </>
        }
      >
        <div className="text-[13px] leading-6 text-slate-700">
          确认删除图号 <span className="font-mono font-semibold">{removingDrawing?.drawingNo}</span> 的登记？
          <div className="mt-2 text-[12px] text-slate-500">只删登记记录，磁盘上的图纸文件不动。</div>
        </div>
      </Modal>
    </PageTemplate>
  )
}
