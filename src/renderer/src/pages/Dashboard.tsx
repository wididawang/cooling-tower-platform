import { useCallback, useEffect, useMemo, useState } from 'react'
import { PROJECT_STATUSES } from '../../../shared/constants'
import type { AppInfo, BackupInfo, Project, ProjectStatus } from '../../../shared/types'
import { toastError, toastSuccess } from '../store/toastStore'

const STATUS_BADGE: Record<ProjectStatus, string> = {
  设计中: 'bg-[#eef4fb] text-[#1e5aa8]',
  切割中: 'bg-[#fdf3e3] text-[#a4670f]',
  组装中: 'bg-[#eaf7ef] text-[#1e7a3f]',
  已交付: 'bg-[#f1f3f5] text-[#5c6670]',
  已暂停: 'bg-[#fdeeee] text-[#b1352a]'
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number): string => `${value}`.padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function Dashboard(): JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [backingUp, setBackingUp] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    const [infoResult, projectResult, backupResult] = await Promise.all([
      window.api.app.info(),
      window.api.project.list({}),
      window.api.app.backupList()
    ])
    if (infoResult.ok) setInfo(infoResult.data)
    else toastError(infoResult.error)
    if (projectResult.ok) setProjects(projectResult.data)
    else toastError(projectResult.error)
    if (backupResult.ok) setBackups(backupResult.data)
    else toastError(backupResult.error)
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

  const runBackup = async (): Promise<void> => {
    setBackingUp(true)
    const result = await window.api.app.backupNow()
    setBackingUp(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`备份完成：${result.data.file}（${formatSize(result.data.sizeBytes)}）`)
    await refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[15px] font-semibold text-slate-800">仪表盘</h1>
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
        <div className="card px-4 py-3">
          <div className="text-[12px] text-slate-500">项目总数</div>
          <div className="mt-1 text-[22px] font-semibold text-slate-800">{projects.length}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-[12px] text-slate-500">在制项目</div>
          <div className="mt-1 text-[22px] font-semibold text-slate-800">{inProgressCount}</div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-[12px] text-slate-500">已交付项目</div>
          <div className="mt-1 text-[22px] font-semibold text-slate-800">
            {projects.filter((project) => project.status === '已交付').length}
          </div>
        </div>
        <div className="card px-4 py-3">
          <div className="text-[12px] text-slate-500">备份份数</div>
          <div className="mt-1 text-[22px] font-semibold text-slate-800">{backups.length}</div>
        </div>
      </div>

      <div className="card px-4 py-3">
        <div className="mb-2 text-[12px] text-slate-500">各状态项目数</div>
        <div className="flex flex-wrap gap-2">
          {statusCounts.map((item) => (
            <span
              key={item.status}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] ${STATUS_BADGE[item.status]}`}
            >
              {item.status}
              <span className="font-semibold">{item.count}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="flex h-10 items-center justify-between border-b border-line px-4">
          <span className="text-[13px] font-medium text-slate-700">最近更新的项目</span>
          <span className="text-[12px] text-slate-400">按更新时间倒序，最多 5 条</span>
        </div>
        {recentProjects.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12px] text-slate-400">还没有项目，去“项目台账”新建第一条</div>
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
                    <span className={`rounded px-1.5 py-0.5 text-[11px] ${STATUS_BADGE[project.status]}`}>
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
      </div>
    </div>
  )
}
