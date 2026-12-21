import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { THEME_LABELS, applyAppearance, getStoredMotionOff, getStoredTheme, type ThemeMode } from '@renderer/utils/theme'
import type {
  AiSettings,
  AppInfo,
  AppLogTail,
  BackupInfo,
  BackupInspect,
  RestoreStatus,
  Settings as SettingsData,
  StorageMigrationSummary
} from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import { PageTemplate } from '@renderer/components/ui'

const SETTINGS_ROOT_TARGET = {
  path: '/settings',
  anchorId: 'settings-root-dir',
  label: '设置 · 项目资料根目录'
}
const SETTINGS_LIBRARY_TARGET = {
  path: '/settings',
  anchorId: 'settings-library-root',
  label: '设置 · 资料库来源目录'
}
const SETTINGS_MATERIAL_TARGET = {
  path: '/settings',
  anchorId: 'settings-material-dir',
  label: '设置 · 单台用料 Excel 目录'
}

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
  anchorId,
  children
}: {
  title: string
  hint?: string
  extra?: ReactNode
  actions?: ReactNode
  folded: boolean
  onToggle: () => void
  anchorId?: string
  children: ReactNode
}): JSX.Element {
  return (
    <div className="tech-panel px-4 py-3" data-issue-anchor={anchorId}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={!folded}
        title={folded ? '点一下展开这张卡' : '点一下收起这张卡'}
        className="-mx-1 flex cursor-pointer items-center gap-2 rounded-ctl px-1.5 py-1 transition-colors hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"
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
        <span className="shrink-0 text-[11px] text-tertiary">{folded ? '▸' : '▾'}</span>
        <span className="shrink-0 text-[13px] font-medium text-primary">{title}</span>
        {hint ? <span className="min-w-0 truncate text-[12px] text-tertiary">{hint}</span> : null}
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
    <div className="flex gap-3 border-b border-line py-2 last:border-b-0">
      <span className="w-[110px] shrink-0 text-[12px] text-secondary">{label}</span>
      <span className="min-w-0 flex-1 break-all font-mono text-[12px] text-primary">{value}</span>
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
  const [pickingPurchase, setPickingPurchase] = useState(false)
  const [pickingInventory, setPickingInventory] = useState(false)
  const [pickingCad, setPickingCad] = useState(false)
  const [savingKeep, setSavingKeep] = useState(false)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [pendingRestore, setPendingRestore] = useState<RestoreStatus | null>(null)
  const [backingUp, setBackingUp] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [migrationSummary, setMigrationSummary] = useState<StorageMigrationSummary | null>(null)
  const [confirmingFile, setConfirmingFile] = useState<string | null>(null)
  const [inspecting, setInspecting] = useState<BackupInspect | null>(null)
  const [confirmingRelaunch, setConfirmingRelaunch] = useState(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [logTail, setLogTail] = useState<AppLogTail | null>(null)
  const [loadingLog, setLoadingLog] = useState(false)
  const [ai, setAi] = useState<AiSettings | null>(null)
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiBaseUrl, setAiBaseUrl] = useState('')
  const [aiModel, setAiModel] = useState('')
  const [aiKey, setAiKey] = useState('')
  const [aiTimeout, setAiTimeout] = useState('60')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiTesting, setAiTesting] = useState(false)
  const [folded, setFolded] = useState<Set<string>>(() => readFolded())
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme())
  const [motionOff, setMotionOff] = useState(() => getStoredMotionOff())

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
    const [listResult, statusResult] = await Promise.all([window.api.app.backupList(), window.api.app.restoreStatus()])
    if (listResult.ok) setBackups(listResult.data)
    else toastError(listResult.error)
    if (statusResult.ok) setPendingRestore(statusResult.data)
    else toastError(statusResult.error)
  }, [])

  const refreshAi = useCallback(async (): Promise<void> => {
    const result = await window.api.ai.get()
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setAi(result.data)
    setAiEnabled(result.data.enabled)
    setAiBaseUrl(result.data.baseUrl)
    setAiModel(result.data.model)
    setAiTimeout(String(result.data.timeoutSec))
    setAiKey('')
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
    void refreshAi()
  }, [refresh, refreshBackups, loadLog, refreshAi])

  const runBackup = async (): Promise<void> => {
    setBackingUp(true)
    const result = await window.api.app.backupNow()
    setBackingUp(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    const fileCount = result.data.fileCount ?? 0
    toastSuccess(`备份完成：数据库 + ${fileCount} 个资料文件`)
    if (result.data.fileWarning) {
      toastError(`数据库已备份，但项目资料没有全部复制：${result.data.fileWarning}`)
    }
    await refreshBackups()
  }

  const migrateStorage = async (): Promise<void> => {
    setMigrating(true)
    try {
      const result = await window.api.app.migrateStorage()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      if (!result.data) return
      setMigrationSummary(result.data)
      toastSuccess('数据位置迁移完成（已复制并校验），重启程序后生效')
      await refresh()
      await refreshBackups()
    } finally {
      setMigrating(false)
    }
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

  /** 备份里的资料只复制到新目录，不和数据库恢复混在一起 */
  const copyBackupFiles = async (item: BackupInfo): Promise<void> => {
    setRestoreBusy(true)
    const result = await window.api.app.restoreFiles(item.file)
    setRestoreBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    if (!result.data) return
    toastSuccess(`资料已复制到 ${result.data.dir}（${result.data.copied} 个文件），没有覆盖现有文件`)
    const opened = await window.api.app.openPath(result.data.dir)
    if (!opened.ok) toastError(opened.error)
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
      toastError(picked.error, SETTINGS_ROOT_TARGET)
      return
    }
    if (!picked.data) {
      setPicking(false)
      return
    }
    const saved = await window.api.settings.set({ rootDir: picked.data })
    setPicking(false)
    if (!saved.ok) {
      toastError(saved.error, SETTINGS_ROOT_TARGET)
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
      toastError(picked.error, SETTINGS_LIBRARY_TARGET)
      return
    }
    if (!picked.data) {
      setPickingLibrary(false)
      return
    }
    const saved = await window.api.settings.set({ libraryRoot: picked.data })
    setPickingLibrary(false)
    if (!saved.ok) {
      toastError(saved.error, SETTINGS_LIBRARY_TARGET)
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
      toastError(picked.error, SETTINGS_MATERIAL_TARGET)
      return
    }
    if (!picked.data) {
      setPickingMaterial(false)
      return
    }
    const saved = await window.api.settings.set({ materialExportDir: picked.data })
    setPickingMaterial(false)
    if (!saved.ok) {
      toastError(saved.error, SETTINGS_MATERIAL_TARGET)
      return
    }
    setSettings(saved.data)
    toastSuccess('单台用料保存目录已切换')
    await refresh()
  }

  const pickPurchaseDir = async (): Promise<void> => {
    setPickingPurchase(true)
    const picked = await window.api.settings.pickPurchaseDir()
    if (!picked.ok) {
      setPickingPurchase(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPickingPurchase(false)
      return
    }
    const saved = await window.api.settings.set({ purchaseExportDir: picked.data })
    setPickingPurchase(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('采购清单保存目录已切换')
    await refresh()
  }

  const pickInventoryDir = async (): Promise<void> => {
    setPickingInventory(true)
    const picked = await window.api.settings.pickInventoryDir()
    if (!picked.ok) {
      setPickingInventory(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPickingInventory(false)
      return
    }
    const saved = await window.api.settings.set({ inventoryExportDir: picked.data })
    setPickingInventory(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('库存材料保存目录已切换')
    await refresh()
  }

  const pickCadDir = async (): Promise<void> => {
    setPickingCad(true)
    const picked = await window.api.settings.pickCadDir()
    if (!picked.ok) {
      setPickingCad(false)
      toastError(picked.error)
      return
    }
    if (!picked.data) {
      setPickingCad(false)
      return
    }
    const saved = await window.api.settings.set({ cadLibraryDir: picked.data })
    setPickingCad(false)
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('CAD 图纸保存目录已切换')
    await refresh()
  }

  const saveAi = async (): Promise<void> => {
    const timeoutSec = Number.parseInt(aiTimeout, 10)
    if (!Number.isInteger(timeoutSec) || timeoutSec < 5 || timeoutSec > 120) {
      toastError('超时时间需为 5 到 120 秒')
      return
    }
    setAiBusy(true)
    const result = await window.api.ai.set({
      enabled: aiEnabled,
      baseUrl: aiBaseUrl,
      model: aiModel,
      timeoutSec,
      ...(aiKey.trim() ? { apiKey: aiKey.trim() } : {})
    })
    setAiBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setAi(result.data)
    setAiKey('')
    toastSuccess(result.data.enabled ? '在线识别设置已保存' : '在线识别已关闭')
  }

  const clearAiKey = async (): Promise<void> => {
    setAiBusy(true)
    const result = await window.api.ai.set({ apiKey: '', enabled: false })
    setAiBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setAi(result.data)
    setAiEnabled(false)
    setAiKey('')
    setAiTimeout(String(result.data.timeoutSec))
    toastSuccess('已清除 API Key，并关闭联网识别')
  }

  const testAi = async (): Promise<void> => {
    setAiTesting(true)
    const result = await window.api.ai.test()
    setAiTesting(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`连接正常 · ${result.data.model} · ${result.data.latencyMs} ms`)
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
    <PageTemplate
      variant="workflow"
      eyebrow="SETTINGS & DATA SAFETY"
      title="设置"
      description="资料目录、备份恢复、在线识别与外观动效统一在本页维护；所有设置只保存在本机。"
      contentClassName="max-w-[1080px]"
    >

      <FoldCard
        title="项目资料根目录"
        hint="新建项目时在这里建编号目录"
        folded={folded.has('rootDir')}
        onToggle={() => toggleFold('rootDir')}
        anchorId="settings-root-dir"
      >
        <div className="mb-2 break-all rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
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
        title="资料库来源目录"
        hint={`${settings?.libraryRoots?.length ?? 0} 个目录，多个可在资料库页添加`}
        folded={folded.has('libraryRoot')}
        onToggle={() => toggleFold('libraryRoot')}
        anchorId="settings-library-root"
      >
        <div className="mb-2 space-y-1 rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
          {(settings?.libraryRoots ?? []).map((root) => (
            <div key={root} className="break-all">
              {root}
            </div>
          ))}
          {settings?.libraryRoots?.length === 0 && <div>—</div>}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={pickingLibrary} onClick={() => void pickLibraryRoot()}>
            {pickingLibrary ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            这里选的是唯一来源，会替换资料库页里加的多目录；只想再加一个目录，请到“资料库”页点“添加目录”。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="单台用料 Excel 保存目录"
        hint="每个塔型一个 Excel"
        folded={folded.has('materialDir')}
        onToggle={() => toggleFold('materialDir')}
        anchorId="settings-material-dir"
      >
        <div className="mb-2 break-all rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.materialExportDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={pickingMaterial} onClick={() => void pickMaterialDir()}>
            {pickingMaterial ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            每个塔型存一个 Excel，文件名就是塔型名；在「单台用料」页点卡片上的「保存」或顶部的「全部导出」写到这里。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="采购清单 Excel 保存目录"
        hint="确认清单后自动导出到这里"
        folded={folded.has('purchaseDir')}
        onToggle={() => toggleFold('purchaseDir')}
      >
        <div className="mb-2 break-all rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.purchaseExportDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={pickingPurchase} onClick={() => void pickPurchaseDir()}>
            {pickingPurchase ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            每张单存一个 Excel（塔型-采购清单-单号）。在采购清单页确认清单后自动写到这里；建单确认窗里也能临时改。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="库存材料 Excel 保存目录"
        hint="导出库存时写到这里"
        folded={folded.has('inventoryDir')}
        onToggle={() => toggleFold('inventoryDir')}
      >
        <div className="mb-2 break-all rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.inventoryExportDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn" disabled={pickingInventory} onClick={() => void pickInventoryDir()}>
            {pickingInventory ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            每次导出生成一个带时间的 Excel（库存材料-年月日-时分秒）。库存页上也能直接改这个目录。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="CAD 图纸保存目录"
        hint="拖入 CAD 时自动复制到这里"
        folded={folded.has('cadDir')}
        onToggle={() => toggleFold('cadDir')}
      >
        <div className="mb-2 break-all rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[12px] text-slate-700">
          {settings?.cadLibraryDir ?? '—'}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="btn shrink-0 whitespace-nowrap"
            disabled={pickingCad}
            onClick={() => void pickCadDir()}
          >
            {pickingCad ? '选择中…' : '选择文件夹'}
          </button>
          <span className="text-[12px] text-slate-400">
            在「冷却塔项目文件 → CAD 图纸」里拖入或添加的 dwg/dxf，会先复制到这个图纸库，再把副本登记到塔型卡；原文件不动。
            默认放在数据目录下的「CAD图纸库」。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="联网识别（合同 / 技术方案）"
        hint={ai?.enabled && ai.hasKey ? '已启用 · 只发文字，不上传原文件' : '可选 · 需自备 OpenAI 兼容接口'}
        folded={folded.has('ai')}
        onToggle={() => toggleFold('ai')}
      >
        <div className="space-y-3">
          <div className="rounded border border-[#f0d9a8] bg-[#fffaf0] px-3 py-2 text-[12px] leading-5 text-[#8a6d3b]">
            采购页识别合同/方案时，先把 PDF/Word 里的文字在本机抽出来（扫描件先走本机 OCR），再把
            <b>文字</b>发给在线模型做结构化提取；不会上传原 PDF/Word。合同可能含敏感信息，请确认你信任所填的服务商。
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-slate-700">
            <input type="checkbox" checked={aiEnabled} onChange={(event) => setAiEnabled(event.target.checked)} />
            启用联网识别（采购页默认勾选“在线识别”，失败自动回退本机规则）
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">接口地址 Base URL</label>
              <input
                className="input"
                placeholder="https://api.deepseek.com/v1"
                value={aiBaseUrl}
                onChange={(event) => setAiBaseUrl(event.target.value)}
              />
            </div>
            <div>
              <label className="label">模型名</label>
              <input
                className="input"
                placeholder="deepseek-chat / doubao-seed-1-6"
                value={aiModel}
                onChange={(event) => setAiModel(event.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-[1fr_120px] gap-3">
            <div>
              <label className="label">API Key {ai?.hasKey ? '（已保存，留空不修改）' : ''}</label>
              <input
                className="input"
                type="password"
                autoComplete="off"
                placeholder={ai?.hasKey ? '已保存，需更换时填新 Key' : '粘贴 API Key'}
                value={aiKey}
                onChange={(event) => setAiKey(event.target.value)}
              />
            </div>
            <div>
              <label className="label">超时（秒）</label>
              <input
                className="input"
                inputMode="numeric"
                value={aiTimeout}
                onChange={(event) => setAiTimeout(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary" disabled={aiBusy} onClick={() => void saveAi()}>
              {aiBusy ? '保存中…' : '保存设置'}
            </button>
            <button type="button" className="btn" disabled={aiTesting} onClick={() => void testAi()}>
              {aiTesting ? '测试中…' : '测试连接（用已保存配置）'}
            </button>
            {ai?.hasKey ? (
              <button type="button" className="btn" disabled={aiBusy} onClick={() => void clearAiKey()}>
                清除 Key
              </button>
            ) : null}
            <span className="text-[11px] text-slate-400">
              密钥用 Windows 凭据加密（DPAPI）后存本机，不会回传到界面。
            </span>
          </div>
          <div className="text-[11px] leading-5 text-slate-400">
            兼容 OpenAI Chat Completions 的服务都行：豆包/火山方舟填 https://ark.cn-beijing.volces.com/api/v3，DeepSeek
            填 https://api.deepseek.com/v1，通义填
            https://dashscope.aliyuncs.com/compatible-mode/v1。模型名按服务商控制台填。
          </div>
        </div>
      </FoldCard>

      <FoldCard
        title="备份与恢复"
        hint="每个备份含数据库 + 项目资料/CAD 文件；资料备份单独保留 7 份"
        extra={
          backups.length > 0 ? (
            <span className="shrink-0 text-[12px] text-slate-500">
              共 {backups.length} 份 · 占用{' '}
              {formatBytes(backups.reduce((sum, item) => sum + item.sizeBytes + (item.fileBytes ?? 0), 0))}
            </span>
          ) : null
        }
        actions={
          <button type="button" className="btn" disabled={backingUp} onClick={() => void runBackup()}>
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
          <span className="text-[12px] text-slate-400">
            每天首次启动或每 6 小时检查一次，当天已有完整备份就跳过；超出份数按时间从旧到新清理。
          </span>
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
            <div className="mt-1 leading-5 text-amber-700">
              这里只恢复数据库；项目资料/CAD 文件不会自动覆盖，需要时在备份列表点「资料复制到新目录」。
            </div>
            <div className="mt-2 flex items-center gap-2">
              {confirmingRelaunch ? (
                <>
                  <span className="text-rose-700">
                    确定现在重启？重启后数据回到{' '}
                    {formatDateTime(pendingRestore.createdAt || pendingRestore.requestedAt)}。
                  </span>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={restoreBusy}
                    onClick={() => void relaunchNow()}
                  >
                    确定重启
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={restoreBusy}
                    onClick={() => setConfirmingRelaunch(false)}
                  >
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
                  <button
                    type="button"
                    className="btn"
                    disabled={restoreBusy}
                    onClick={() => void cancelPendingRestore()}
                  >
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
              const nearlyEmpty = preview
                ? preview.cards === 0 && preview.materials === 0 && preview.orders === 0 && preview.files === 0
                : false
              return (
                <div key={item.file} className="flex items-center gap-3 border-b border-[#eef0f3] py-2 last:border-b-0">
                  <span className="font-mono text-[12px] text-slate-700">{formatDateTime(item.createdAt)}</span>
                  <span className="text-[12px] text-slate-500">
                    {formatBytes(item.sizeBytes + (item.fileBytes ?? 0))}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {item.includesFiles
                      ? `${item.fileCount ?? 0} 个资料文件`
                      : item.fileCount !== undefined
                        ? `资料 ${item.fileCount} 个（未完整）`
                        : '仅数据库'}
                    {item.manifestVersion === 2 ? ' · 清单 v2' : ' · 旧版清单'}
                  </span>
                  {item.sizeBytes < 1024 * 1024 && (
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">体积很小</span>
                  )}
                  {isPreRestoreBackup(item.file) && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                      恢复前自动备份
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-2">
                    {confirmingFile === item.file ? (
                      <>
                        <span className="text-[12px] text-rose-600">
                          恢复会用这份备份的数据库覆盖当前数据（项目资料不会自动覆盖）
                          {preview
                            ? `；里面是 ${preview.cards} 个塔型 / ${preview.materials} 条物料 / ${preview.orders} 张采购单 / ${preview.files} 个资料文件`
                            : ''}
                          {inspecting
                            ? inspecting.hashVerified
                              ? '；数据库 SHA-256 校验通过'
                              : '；旧备份未做 hash 校验（旧版清单兼容）'
                            : ''}
                          ，确定？
                        </span>
                        {nearlyEmpty && (
                          <span className="text-[12px] font-medium text-rose-700">
                            这份备份几乎是空的，恢复后数据会大幅减少
                          </span>
                        )}
                        {preview && preview.files > 0 ? (
                          <button
                            type="button"
                            className="btn"
                            disabled={restoreBusy}
                            onClick={() => void copyBackupFiles(item)}
                          >
                            资料复制到新目录
                          </button>
                        ) : null}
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
        title="外观与动效"
        hint="深色科技 / 浅色办公 / 高对比度，以及关闭界面动效"
        folded={folded.has('appearance')}
        onToggle={() => toggleFold('appearance')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 text-[12px] text-slate-500">界面主题</span>
          {(Object.keys(THEME_LABELS) as ThemeMode[]).map((key) => (
            <button
              key={key}
              type="button"
              className={theme === key ? 'btn-primary h-8 px-3 text-[12px]' : 'btn h-8 px-3 text-[12px]'}
              onClick={() => {
                setTheme(key)
                applyAppearance(key, motionOff)
              }}
            >
              {THEME_LABELS[key]}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className="w-20 text-[12px] text-secondary">减少动态效果</span>
          <button
            type="button"
            aria-pressed={!motionOff}
            className={motionOff ? 'btn h-8 px-3 text-[12px]' : 'btn-primary h-8 px-3 text-[12px]'}
            onClick={() => {
              setMotionOff(false)
              applyAppearance(theme, false)
            }}
          >
            恢复正常动效
          </button>
          <button
            type="button"
            aria-pressed={motionOff}
            className={motionOff ? 'btn-primary h-8 px-3 text-[12px]' : 'btn h-8 px-3 text-[12px]'}
            onClick={() => {
              setMotionOff(true)
              applyAppearance(theme, true)
            }}
          >
            减少动态效果
          </button>
          <span className="text-[11px] leading-5 text-tertiary">
            系统启用“减少动态效果”时自动不播放非必要动画；这里的选择只保存在本机。
          </span>
        </div>
      </FoldCard>

      <FoldCard
        title="运行日志"
        hint="打不开文件、导出失败、识别报错都记在这里"
        actions={
          <>
            <button type="button" className="btn" disabled={loadingLog} onClick={() => void loadLog()}>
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
          {logTail && logTail.lines.length > 0 ? `${logTail.file} · 最近 ${logTail.lines.length} 行` : '还没有日志'}
        </div>
        <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap rounded border border-line bg-app-elevated px-3 py-2 font-mono text-[11px] leading-5 text-slate-700">
          {logTail && logTail.lines.length > 0 ? logTail.lines.join('\n') : '暂无日志'}
        </pre>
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
        <InfoRow
          label="存储模式"
          value={
            info?.storageMode === 'legacy'
              ? '旧版数据目录（G:/LC 旧位置）'
              : info?.storageMode === 'portable'
                ? '便携数据目录（AppData）'
                : info?.storageMode === 'custom'
                  ? '自定义数据目录'
                  : '—'
          }
        />
        <InfoRow label="数据目录" value={info?.dataDir ?? '—'} />
        <InfoRow label="数据库文件" value={info?.dbPath ?? '—'} />
        <InfoRow label="备份目录" value={info?.backupDir ?? '—'} />
        <InfoRow label="最近备份" value={info?.lastBackupPath ?? '还没有备份'} />

        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <button type="button" className="btn" disabled={migrating} onClick={() => void migrateStorage()}>
            {migrating ? '迁移中（复制并校验）…' : '迁移数据位置…'}
          </button>
          <span className="text-[11px] leading-5 text-slate-400">
            选择新文件夹后，程序会在线备份数据库到 staging 并逐项校验（完整性、结构版本、关键表行数、项目资料/CAD
            文件数量），全部通过才切换；失败不改动当前数据。迁移完成后需重启生效。
          </span>
        </div>
        {migrationSummary ? (
          <div className="mt-2 rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-[12px] leading-5 text-emerald-900">
            <div className="font-medium">数据已迁移到新位置，重启程序后生效</div>
            <div className="mono mt-1 break-all text-[11px]">新数据库：{migrationSummary.newDbPath}</div>
            <div className="mt-1">
              已校验：结构 v{migrationSummary.schemaVersion}｜项目 {migrationSummary.rowCounts.projects}｜采购单{' '}
              {migrationSummary.rowCounts.purchaseOrders}｜资料索引 {migrationSummary.rowCounts.libraryFiles}｜产品{' '}
              {migrationSummary.rowCounts.coolingProducts}｜项目资料 {migrationSummary.copiedProjects} 个文件｜CAD{' '}
              {migrationSummary.copiedCadFiles} 个文件
            </div>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn-primary h-7" onClick={() => void relaunchNow()}>
                立即重启生效
              </button>
              <span className="self-center text-[11px] text-emerald-700">未重启前当前程序仍使用旧数据库</span>
            </div>
          </div>
        ) : null}
      </FoldCard>
    </PageTemplate>
  )
}
