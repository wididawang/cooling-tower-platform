import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PROJECT_STATUSES } from '@shared/constants'
import type { AppInfo, BackupInfo, Project, PurchaseOrder } from '@shared/types'
import EmptyState from '@renderer/components/EmptyState'
import {
  formatBytes,
  formatDateTime,
  PROJECT_STATUS_BADGE,
  PURCHASE_STATUS_BADGE
} from '@renderer/utils/format'
import { toastError, toastSuccess } from '@renderer/store/toastStore'

export default function Dashboard(): JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [backingUp, setBackingUp] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    const [infoResult, projectResult, backupResult, orderResult] = await Promise.all([
      window.api.app.info(),
      window.api.project.list({}),
      window.api.app.backupList(),
      window.api.purchase.list()
    ])
    if (infoResult.ok) setInfo(infoResult.data)
    else toastError(infoResult.error)
    if (projectResult.ok) setProjects(projectResult.data)
    else toastError(projectResult.error)
    if (backupResult.ok) setBackups(backupResult.data)
    else toastError(backupResult.error)
    if (orderResult.ok) setOrders(orderResult.data)
    else toastError(orderResult.error)
    setLoading(false)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const statusCounts = useMemo(() => {
    return PROJECT_STATUSES.map((status) => ({
      status,
      count: projects.filter((project) => project.status === status).length
    }))
  }, [projects])

  const inProgressCount = useMemo(
    () => projects.filter((project) => project.status !== '已交付' && project.status !== '已暂停').length,
    [projects]
  )

  const recentProjects = useMemo(() => projects.slice(0, 5), [projects])
  const recentOrders = useMemo(() => orders.slice(0, 5), [orders])

  const runBackup = async (): Promise<void> => {
    setBackingUp(true)
    const result = await window.api.app.backupNow()
    setBackingUp(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`数据库备份完成：${result.data.file}（${formatBytes(result.data.sizeBytes)}）`)
    await refresh()
  }

  const kpis = [
    { label: '项目总数', value: projects.length, dot: 'bg-brand' },
    { label: '在制项目', value: inProgressCount, dot: 'bg-[#e0a336]' },
    { label: '已交付项目', value: projects.filter((project) => project.status === '已交付').length, dot: 'bg-[#2fa46b]' },
    { label: '备份份数', value: backups.length, dot: 'bg-slate-400' }
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="page-title">仪表盘</h1>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" disabled={loading} onClick={() => void refresh()}>
            {loading ? '刷新中…' : '刷新'}
          </button>
          <button type="button" className="btn-primary" disabled={backingUp} onClick={() => void runBackup()}>
            {backingUp ? '备份中…' : '立即备份'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {kpis.map((item) => (
          <div key={item.label} className="card px-4 py-3.5 transition-shadow hover:shadow-pop">
            <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} />
              {item.label}
            </div>
            <div className="mt-1.5 text-[24px] font-semibold leading-none tracking-[-0.3px] text-slate-800">
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {/* 每天开工的固定三步，新手不用记菜单在哪 */}
      <div className="card px-4 py-3">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-[13px] font-medium text-slate-700">日常三步</span>
          <span className="text-[11px] text-slate-400">识别合同 → 查单台用料 → 出采购清单</span>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {[
            {
              step: '1',
              title: '新建 / 导入合同',
              desc: '把合同或方案丢进采购清单页，自动识别型号和台数',
              to: '/bom'
            },
            {
              step: '2',
              title: '核单台用料',
              desc: '同名塔型卡里改数量、补规格，一塔型一张卡',
              to: '/unit-materials'
            },
            {
              step: '3',
              title: '按台数出清单',
              desc: '一键按 N 台生成采购明细，核对后导出 Excel',
              to: '/bom'
            }
          ].map((item) => (
            <Link
              key={item.step}
              to={item.to}
              className="group flex gap-2.5 rounded-ctl border border-line/80 bg-[#fbfcfe] px-3 py-2.5 transition-colors hover:border-brand/40 hover:bg-brand-50/60"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[12px] font-semibold text-brand">
                {item.step}
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-slate-700 group-hover:text-brand">
                  {item.title}
                </span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{item.desc}</span>
              </span>
            </Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="card px-4 py-3">
          <div className="mb-2 text-[12px] text-slate-500">各状态项目数</div>
          <div className="flex flex-col gap-1">
            {statusCounts.map((item) => (
              <div
                key={item.status}
                className="flex items-center justify-between rounded-ctl px-2 py-1.5 text-[12px] hover:bg-[#fafbfc]"
              >
                <span className={`rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[item.status]}`}>
                  {item.status}
                </span>
                <span className="font-semibold tabular-nums text-slate-700">{item.count}</span>
              </div>
            ))}
          </div>
          {projects.length === 0 ? (
            <Link to="/projects" className="mt-2 block text-[11px] text-brand hover:underline">
              还没有项目，去新建 →
            </Link>
          ) : null}
        </div>

        <div className="card col-span-2">
          <div className="flex h-10 items-center justify-between border-b border-line px-4">
            <span className="text-[13px] font-medium text-slate-700">最近订单</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">按创建时间倒序，最多 5 条</span>
              <Link to="/bom" className="text-[11px] text-brand hover:underline">
                全部订单 →</Link>
            </div>
          </div>
          {recentOrders.length === 0 ? (
            <div className="py-7">
              <EmptyState title="还没有采购订单" description="去「采购清单」新建一张，或直接丢合同进去自动识别。" />
            </div>
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th w-[132px]">订单号</th>
                  <th className="th">塔型</th>
                  <th className="th w-[86px] text-right">台数</th>
                  <th className="th w-[92px]">状态</th>
                  <th className="th w-[130px]">创建时间</th>
                </tr>
              </thead>
              <tbody>
                {recentOrders.map((order) => (
                  <tr key={order.id} className="even:bg-[#fafbfc]">
                    <td className="td font-mono text-[12px]">{order.code}</td>
                    <td className="td truncate">{order.model}</td>
                    <td className="td text-right tabular-nums">{order.towerQty}</td>
                    <td className="td">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] ${PURCHASE_STATUS_BADGE[order.status].className}`}
                      >
                        {PURCHASE_STATUS_BADGE[order.status].label}
                      </span>
                    </td>
                    <td className="td text-slate-500">{formatDateTime(order.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="flex h-10 items-center justify-between border-b border-line px-4">
          <span className="text-[13px] font-medium text-slate-700">最近更新的项目</span>
          <span className="text-[12px] text-slate-400">按更新时间倒序，最多 5 条</span>
        </div>
        {recentProjects.length === 0 ? (
          <div className="py-8">
            <EmptyState title="还没有项目" description="去「项目台账」新建第一条，系统会按项目编号建好 7 个规范子目录。" />
          </div>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th w-[160px]">编号</th>
                <th className="th">名称</th>
                <th className="th w-[140px]">客户</th>
                <th className="th w-[100px]">状态</th>
                <th className="th w-[140px]">更新时间</th>
              </tr>
            </thead>
            <tbody>
              {recentProjects.map((project) => (
                <tr key={project.id} className="even:bg-[#fafbfc]">
                  <td className="td font-mono">{project.code}</td>
                  <td className="td">{project.name}</td>
                  <td className="td">{project.customer ?? '—'}</td>
                  <td className="td">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${PROJECT_STATUS_BADGE[project.status]}`}>
                      {project.status}
                    </span>
                  </td>
                  <td className="td text-slate-500">{formatDateTime(project.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card px-4 py-3">
        <div className="mb-2 text-[13px] font-medium text-slate-700">运行信息</div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
          <div className="flex gap-2">
            <span className="w-[84px] shrink-0 text-slate-500">数据库文件</span>
            <span className="break-all font-mono text-slate-700">{info?.dbPath ?? '—'}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-[84px] shrink-0 text-slate-500">备份目录</span>
            <span className="break-all font-mono text-slate-700">{info?.backupDir ?? '—'}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-[84px] shrink-0 text-slate-500">资料根目录</span>
            <span className="break-all font-mono text-slate-700">{info?.rootDir ?? '—'}</span>
          </div>
          <div className="flex gap-2">
            <span className="w-[84px] shrink-0 text-slate-500">最近备份</span>
            <span className="text-slate-700">
              {backups.length > 0 ? `${formatDateTime(backups[0]?.createdAt ?? null)}` : '尚无备份'}
            </span>
          </div>
        </div>
        <p className="mt-3 border-t border-line pt-2 text-[11px] leading-relaxed text-slate-400">
          备份只含数据库（卡片、订单、物料这些记录）。图纸、合同、清单等文件在「资料根目录」里，请定期把整个目录一起复制到移动硬盘或网盘。
        </p>
      </div>
    </div>
  )
}

