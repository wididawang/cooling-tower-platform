import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PROJECT_STATUSES } from '@shared/constants'
import type { Project, ProjectStatus } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import Modal from '@renderer/components/Modal'
import { useProjectStore } from '@features/project/ui/store'
import { formatDateTime, PROJECT_STATUS_BADGE } from '@renderer/utils/format'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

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

export default function Projects(): JSX.Element {
  const navigate = useNavigate()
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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 200)
    return () => window.clearTimeout(timer)
  }, [keyword, status, load])

  function setField<K extends keyof FormState>(key: K, value: FormState[K]): void {
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  const openCreate = (): void => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  const openEdit = (project: Project): void => {
    setEditing(project)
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

  const submit = async (): Promise<void> => {
    if (!editing && form.code.trim().length === 0) {
      toastError('请填写项目编号')
      return
    }
    if (form.name.trim().length === 0) {
      toastError('请填写项目名称')
      return
    }
    setSaving(true)
    const result = editing
      ? await window.api.project.update({
          id: editing.id,
          patch: {
            name: form.name,
            customer: form.customer,
            contractNo: form.contractNo,
            towerType: form.towerType,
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
          status: form.status,
          remark: form.remark
        })
    setSaving(false)
    if (!result.ok) {
      toastError(result.error)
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

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="page-title">项目台账</h1>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" onClick={() => void openDeleted()}>
            最近删除
          </button>
          <button type="button" className="btn-primary" onClick={openCreate}>
            + 新建项目
          </button>
        </div>
      </div>

      <div className="card flex items-center gap-2 px-3 py-2">
        <input
          className="input max-w-[280px]"
          placeholder="搜索编号 / 名称 / 客户"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <select
          className="input max-w-[140px]"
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
        <span className="ml-auto text-[12px] text-slate-400">
          {loading ? '加载中…' : `共 ${items.length} 个项目`}
        </span>
      </div>

      <div className="card overflow-hidden">
        {items.length === 0 ? (
          <EmptyState
            title="还没有项目"
            description="点“新建项目”录入第一条：编号用 客户简称-年月-流水，保存时会自动在资料根目录下建好 7 个规范子目录。"
            action={
              <button type="button" className="btn" onClick={openCreate}>
                新建项目
              </button>
            }
          />
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th w-[170px]">编号</th>
                <th className="th">名称</th>
                <th className="th w-[150px]">客户</th>
                <th className="th w-[120px]">塔型</th>
                <th className="th w-[96px]">状态</th>
                <th className="th w-[140px]">更新时间</th>
                <th className="th w-[110px]">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((project) => (
                <tr key={project.id} className="h-9 even:bg-[#fafbfc] hover:bg-[#f7f9fb]">
                  <td className="td font-mono text-slate-800">
                    <button
                      type="button"
                      className="text-brand hover:underline"
                      onClick={() => navigate(`/projects/${project.id}`)}
                    >
                      {project.code}
                    </button>
                  </td>
                  <td className="td">{project.name}</td>
                  <td className="td">{project.customer ?? '—'}</td>
                  <td className="td">{project.towerType ?? '—'}</td>
                  <td className="td">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[project.status]}`}>
                      {project.status}
                    </span>
                  </td>
                  <td className="td text-slate-500">{formatDateTime(project.updatedAt)}</td>
                  <td className="td">
                    <div className="flex items-center gap-3">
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
                        className="text-[#b1352a] hover:underline"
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
        title={editing ? `编辑项目 ${editing.code}` : '新建项目'}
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
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <div>
            <label className="label">
              项目编号 <span className="text-[#b1352a]">*</span>
            </label>
            <input
              className="input font-mono disabled:bg-[#f5f6f8] disabled:text-slate-500"
              placeholder="如 KLDE-2512-01"
              value={form.code}
              disabled={editing !== null}
              onChange={(event) => setField('code', event.target.value)}
            />
            <div className="mt-1 text-[11px] text-slate-400">
              {editing ? '编号涉及目录，本期不可修改' : '客户简称-年月-流水，只允许中文/字母/数字/短横线'}
            </div>
          </div>
          <div>
            <label className="label">
              项目名称 <span className="text-[#b1352a]">*</span>
            </label>
            <input
              className="input"
              placeholder="如 某厂 80T 逆流塔"
              value={form.name}
              onChange={(event) => setField('name', event.target.value)}
            />
          </div>
          <div>
            <label className="label">客户</label>
            <input className="input" value={form.customer} onChange={(event) => setField('customer', event.target.value)} />
          </div>
          <div>
            <label className="label">合同号</label>
            <input
              className="input"
              value={form.contractNo}
              onChange={(event) => setField('contractNo', event.target.value)}
            />
          </div>
          <div>
            <label className="label">塔型 / 型号</label>
            <input
              className="input"
              value={form.towerType}
              onChange={(event) => setField('towerType', event.target.value)}
            />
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
                    <th className="th w-[170px]">原编号</th>
                    <th className="th">项目名称</th>
                    <th className="th w-[150px]">客户</th>
                    <th className="th w-[135px]">删除时间</th>
                    <th className="th w-[90px]">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {deletedList.map((project) => (
                    <tr key={project.id} className="h-9 even:bg-[#fafbfc]">
                      <td className="td font-mono text-slate-600">{displayCode(project)}</td>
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
    </div>
  )
}
