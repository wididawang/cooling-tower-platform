import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { AppInfo, AppLogTail, BackupInfo, BackupInspect, RestoreStatus, Settings as SettingsData } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'

/** 设置页每张卡的收起状态，关程序再打开也保持 */
const FOLDED_KEY = 'cooling.settings.foldedCards'

function readFolded(): Set<string> {
  try {
    const raw = window.localStorage.getItem(FOLDED_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

function FoldCard({
  title,
  hint,
  extra,
  actions,
  folded,
  onToggle,
  children
}: {
  title: string
  hint?: string
  extra?: ReactNode
  actions?: ReactNode
  folded: boolean
  onToggle: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <div className="card px-4 py-3">
      <div
        role="button"
        tabIndex={0}
        title={folded ? '点一下展开这张卡' : '点一下收起这张卡'}
        className="-mx-1 flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-50"
        onClick={(event) => {
          // 标题行上的按钮各管各的，点它们不折叠
          if ((event.target as HTMLElement).closest('button')) return
          onToggle()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          if ((event.target as HTMLElement).closest('button')) return
          event.preventDefault()
          onToggle()
        }}
      >
        <span className="shrink-0 text-[11px] text-slate-400">{folded ? '▸' : '▾'}</span>
        <span className="shrink-0 text-[13px] font-medium text-slate-700">{title}</span>
        {hint ? <span className="min-w-0 truncate text-[12px] text-slate-400">{hint}</span> : null}
        {extra}
        {actions ? <span className="ml-auto flex shrink-0 items-center gap-2">{actions}</span> : null}
      </div>
      {folded ? null : <div className="mt-2">{children}</div>}
    </div>
  )
}

function baseName(file: string): string {
  const parts = file.split(/[\\/]/)
  return parts[parts.length - 1] ?? file
}

function isPreRestoreBackup(file: string): boolean {
  return /-pre-restore\.db$/.test(file)
}

function InfoRow({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex gap-3 border-b border-[#eef0f3] py-2 last:border-b-0">
      <span className="w-[110px] shrink-0 text-[12px] text-slate-500">{label}</span>
      <span className="min-w-0 flex-1 break-all font-mono text-[12px] text-slate-700">{value}</span>
    </div>
  )
}

export default function Settings(): JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<SettingsData | null>(null)
  const [keepInput, setKeepInput] = useState('30')
  const [picking, setPicking] = useState(false)
  const [pickingLibrary, setPickingLibrary] = useState(false)
  const [pickingMaterial, setPickingMaterial] = useState(false)
  const [savingKeep, setSavingKeep] = useState(false)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [pendingRestore, setPendingRestore] = useState<RestoreStatus | null>(null)
  const [backingUp, setBackingUp] = useState(false)
  const [confirmingFile, setConfirmingFile] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState<BackupInspect | null>(null)
  const [confirmingRelaunch, setConfirmingRelaunch] = useState(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [logTail, setLogTail] = useState<AppLogTail | null>(null)
  const [loadingLog, setLoadingLog] = useState(false)
  const [folded, setFolded] = useState<Set<string>>(() => readFolded())

  useEffect(() => {
    try {
      window.localStorage.setItem(FOLDED_KEY, JSON.stringify([...folded]))
    } catch {
      // 存不下就算了，下次打开全部展开
    }
  }, [folded])

  const toggleFold = (id: string): void => {
    setFolded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const loadLog = useCallback(async (): Promise<void> => {
    setLoadingLog(true)
    const result = await window.api.app.logTail(200)
    setLoadingLog(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setLogTail(result.data)
  }, [])

  const refreshBackups = useCallback(async (): Promise<void> => {
    const [listResult, statusResult] = await Promise.all([
      window.api.app.backupList(),
      window.api.app.restoreStatus()
    ])
    if (listResult.ok) setBackups(listResult.data)
    else toastError(listResult.error)
    if (statusResult.ok) setPendingRestore(statusResult.data)
    else toastError(statusResult.error)
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    const [infoResult, settingsResult] = await Promise.all([window.api.app.info(), window.api.settings.get()])
    if (infoResult.ok) setInfo(infoResult.data)
    else toastError(infoResult.error)
    if (settingsResult.ok) {
      setSettings(settingsResult.data)
      setKeepInput(String(settingsResult.data.backupKeep))
    } else {
      toastError(settingsResult.error)
    }
  }, [])

  useEffect(() => {
    void refresh()
    void refreshBackups()
    void loadLog()
  }, [refresh, refreshBackups, loadLog])

  const runBackup = async (): Promise<void> => {
    setBackingUp(true)
    const result = await window.api.app.backupNow()
    setBackingUp(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess('备份完成')
    await refreshBackups()
  }

  /** 点「恢复」先看这份备份里到底有多少数据，避免把空库备份当成回滚点 */
  const previewRestore = async (item: BackupInfo): Promise<void> => {
    setRestoreBusy(true)
    const result = await window.api.app.restoreInspect(item.file)
    setRestoreBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setInspecting(result.data)
    setConfirmingFile(item.file)
  }

  const scheduleRestoreTo = async (item: BackupInfo): Promise<void> => {
    setRestoreBusy(true)
    const result = await window.api.app.restoreSchedule(item.file, item.createdAt)
    setRestoreBusy(false)
    setConfirmingFile(null)
    setInspecting(null)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setPendingRestore(result.data)
    toastSuccess('已安排恢复，点「立即重启」后生效')
  }

  const cancelPendingRestore = async (): Promise<void> => {
    setRestoreBusy(true)
    const result = await window.api.app.restoreCancel()
    setRestoreBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setPendingRestore(null)
    setConfirmingRelaunch(false)
    toastSuccess('已取消恢复')
    await refreshBackups()
  }

  const relaunchNow = async (): Promise<void> => {
    const result = await window.api.app.relaunch()
    if (!result.ok) toastError(result.error)
  }

  const pickRootDir = async (): Promise<void> => {
    setPicking(true)
    const picked = await window.api.settings.pickRootDir()
    if (!picked.ok) {
      setPicking(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPicking(false)
      return
    }
    const saved = await window.api.settings.set({ rootDir: picked.data })
    setPicking(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('资料根目录已保存（只影响以后新建的项目）')
    await refresh()
  }

  const pickLibraryRoot = async (): Promise<void> => {
    setPickingLibrary(true)
    const picked = await window.api.settings.pickLibraryRoot()
    if (!picked.ok) {
      setPickingLibrary(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPickingLibrary(false)
      return
    }
    const saved = await window.api.settings.set({ libraryRoot: picked.data })
    setPickingLibrary(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('资料库目录已保存，到“资料库”页点重建索引即可')
  }

  const pickMaterialDir = async (): Promise<void> => {
    setPickingMaterial(true)
    const picked = await window.api.settings.pickMaterialDir()
    if (!picked.ok) {
      setPickingMaterial(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPickingMaterial(false)
      return
    }
    const saved = await window.api.settings.set({ materialExportDir: picked.data })
    setPickingMaterial(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('单台用料保存目录已切换')
    await refresh()
  }

  const saveBackupKeep = async (): Promise<void> => {
    const keep = Number.parseInt(keepInput, 10)
    if (!Number.isInteger(keep) || keep < 1 || keep > 365) {
      toastError('备份保留份数需为 1 到 365 的整数')
      return
    }
    setSavingKeep(true)
    const result = await window.api.settings.set({ backupKeep: keep })
    setSavingKeep(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setSettings(result.data)
    toastSuccess('备份保留份数已保存')
  }

  const openDataDir = async (): Promise<void> => {
    if (!info) return
    const result = await window.api.app.openPath(info.dataDir)
    if (!result.ok) toastError(result.error)
  }

  const openLogDir = async (): Promise<void> => {
    if (!logTail) return
    const result = await window.api.app.openPath(logTail.dir)
    if (!result.ok) toastError(result.error)
  }

  return (
    <div className="flex max-w-[920px] flex-col gap-4">
      <h1 className="page-title">设置</h1>

      <FoldCard
        title="项目资料根目录"
        hint="新建项目时在这里建编号目录"
        folded={folded.has('rootDir')}
        onToggle={() => toggleFold('rootDir')}
      >
        <div className="mb-2 break-all rounded border border-line bg-[#f9fafb] px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.rootDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={picking} onClick={() => void pickRootDir()}>
            {picking ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            新建项目时在这个目录下建 &lt;项目编号&gt; 和 7 个规范子目录；改这里不会搬动已有资料。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="资料库根目录"
        hint="资料库只索引这里已有的文件"
        folded={folded.has('libraryRoot')}
        onToggle={() => toggleFold('libraryRoot')}
      >
        <div className="mb-2 break-all rounded border border-line bg-[#f9fafb] px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.libraryRoot ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={pickingLibrary} onClick={() => void pickLibraryRoot()}>
            {pickingLibrary ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            资料库只索引这里已有的文件，不复制、不搬动；扫描后可按“闭式 / 开式”分类查。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="单台用料 Excel 保存目录"
        hint="每个塔型一个 Excel"
        folded={folded.has('materialDir')}
        onToggle={() => toggleFold('materialDir')}
      >
        <div className="mb-2 break-all rounded border border-line bg-[#f9fafb] px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.materialExportDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="btn"
            disabled={pickingMaterial}
            onClick={() => void pickMaterialDir()}
          >
            {pickingMaterial ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            每个塔型存一个 Excel，文件名就是塔型名；在「单台用料」页点卡片上的「保存」或顶部的「全部导出」写到这里。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="备份与恢复"
        hint="备份只含数据库，不含项目图纸和附件"
        extra={
          backups.length > 0 ? (
            <span className="shrink-0 text-[12px] text-slate-500">
              共 {backups.length} 份 · 占用 {formatBytes(backups.reduce((sum, item) => sum + item.sizeBytes, 0))}
            </span>
          ) : null
        }
        actions={
          <button
            type="button"
            className="btn"
            disabled={backingUp}
            onClick={() => void runBackup()}
          >
            {backingUp ? '备份中…' : '立即备份'}
          </button>
        }
        folded={folded.has('backup')}
        onToggle={() => toggleFold('backup')}
      >
        <div className="flex items-center gap-3">
          <span className="text-[12px] text-slate-500">保留份数</span>
          <input
            className="input w-[100px]"
            type="number"
            min={1}
            max={365}
            value={keepInput}
            onChange={(event) => setKeepInput(event.target.value)}
          />
          <span className="text-[12px] text-slate-400">每天首次启动自动备份一次，超出份数按时间从旧到新清理。</span>
          <button
            type="button"
            className="btn-primary ml-auto"
            disabled={savingKeep}
            onClick={() => void saveBackupKeep()}
          >
            {savingKeep ? '保存中…' : '保存'}
          </button>
        </div>

        {pendingRestore && (
          <div className="mt-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
            <div className="font-medium">已安排下次启动时恢复：{baseName(pendingRestore.file)}</div>
            <div className="mt-1 leading-5 text-amber-800">
              备份时间 {formatDateTime(pendingRestore.createdAt || pendingRestore.requestedAt)}，当前数据还没有被改动。
              点「立即重启」后，程序会先把当前数据另存一份（pre-restore），再用这份备份替换。
              <span className="font-medium">重启前这段时间里的改动不会进这个备份，重启后会被覆盖。</span>
            </div>
            <div className="mt-2 flex items-center gap-2">
              {confirmingRelaunch ? (
                <>
                  <span className="text-rose-700">确定现在重启？重启后数据回到 {formatDateTime(pendingRestore.createdAt || pendingRestore.requestedAt)}。</span>
                  <button type="button" className="btn-primary" disabled={restoreBusy} onClick={() => void relaunchNow()}>
                    确定重启
                  </button>
                  <button type="button" className="btn" disabled={restoreBusy} onClick={() => setConfirmingRelaunch(false)}>
                    再想想
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={restoreBusy}
                    onClick={() => setConfirmingRelaunch(true)}
                  >
                    立即重启
                  </button>
                  <button type="button" className="btn" disabled={restoreBusy} onClick={() => void cancelPendingRestore()}>
                    取消恢复
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="mt-3 max-h-[320px] overflow-y-auto border-t border-[#eef0f3]">
          {backups.length === 0 ? (
            <div className="py-2 text-[12px] text-slate-400">还没有备份，点右上角「立即备份」生成第一份。</div>
          ) : (
            backups.map((item) => {
              const preview = inspecting && inspecting.file === item.file ? inspecting.summary : null
              const nearlyEmpty = preview ? preview.cards === 0 && preview.materials === 0 && preview.orders === 0 : false
              return (
              <div
                key={item.file}
                className="flex items-center gap-3 border-b border-[#eef0f3] py-2 last:border-b-0"
              >
                <span className="font-mono text-[12px] text-slate-700">{formatDateTime(item.createdAt)}</span>
                <span className="text-[12px] text-slate-500">{formatBytes(item.sizeBytes)}</span>
                {item.sizeBytes < 1024 * 1024 && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">体积很小</span>
                )}
                {isPreRestoreBackup(item.file) && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">恢复前自动备份</span>
                )}
                <span className="ml-auto flex items-center gap-2">
                  {confirmingFile === item.file ? (
                    <>
                      <span className="text-[12px] text-rose-600">
                        恢复会用这份备份覆盖当前数据
                        {preview
                          ? `（里面是 ${preview.cards} 个塔型 / ${preview.materials} 条物料 / ${preview.orders} 张采购单）`
                          : ''}
                        ，确定？
                      </span>
                      {nearlyEmpty && (
                        <span className="text-[12px] font-medium text-rose-700">这份备份几乎是空的，恢复后数据会大幅减少</span>
                      )}
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={restoreBusy}
                        onClick={() => void scheduleRestoreTo(item)}
                      >
                        {restoreBusy ? '安排中…' : '确认恢复'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={restoreBusy}
                        onClick={() => {
                          setConfirmingFile(null)
                          setInspecting(null)
                        }}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn"
                      disabled={restoreBusy || pendingRestore !== null}
                      onClick={() => void previewRestore(item)}
                    >
                      恢复
                    </button>
                  )}
                </span>
              </div>
              )
            })
          )}
        </div>
      </FoldCard>

      <FoldCard
        title="运行日志"
        hint="打不开文件、导出失败、识别报错都记在这里"
        actions={
          <>
            <button
              type="button"
              className="btn"
              disabled={loadingLog}
              onClick={() => void loadLog()}
            >
              {loadingLog ? '读取中…' : '刷新'}
            </button>
            <button type="button" className="btn" disabled={!logTail} onClick={() => void openLogDir()}>
              打开日志文件夹
            </button>
          </>
        }
        folded={folded.has('log')}
        onToggle={() => toggleFold('log')}
      >
        <div className="mb-1 text-[12px] text-slate-500">
          {logTail && logTail.lines.length > 0
            ? `${logTail.file} · 最近 ${logTail.lines.length} 行`
            : '还没有日志'}
        </div>
        <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap rounded border border-line bg-[#f9fafb] px-3 py-2 font-mono text-[11px] leading-5 text-slate-700">{logTail && logTail.lines.length > 0 ? logTail.lines.join('\n') : '暂无日志'}</pre>
      </FoldCard>

      <FoldCard
        title="数据与版本"
        actions={
          <button type="button" className="btn" onClick={() => void openDataDir()}>
            打开数据目录
          </button>
        }
        folded={folded.has('about')}
        onToggle={() => toggleFold('about')}
      >
        <InfoRow label="平台版本" value={info ? `v${info.version}` : '—'} />
        <InfoRow label="数据目录" value={info?.dataDir ?? '—'} />
        <InfoRow label="数据库文件" value={info?.dbPath ?? '—'} />
        <InfoRow label="备份目录" value={info?.backupDir ?? '—'} />
      </FoldCard>
    </div>
  )
}
