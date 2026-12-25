import { useCallback, useEffect, useState } from 'react'
import { Copy, FolderOpen } from 'lucide-react'
import type {
  AppInfo,
  AppLogTail,
  BackupInfo,
  BackupInspect,
  BackupVerifyResult,
  RestoreStatus,
  StorageMigrationSummary
} from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatBytes, formatDateTime } from '@renderer/utils/format'
import Modal from '@renderer/components/Modal'
import {
  DataTable,
  InfoCard,
  PageContainer,
  PageTitle,
  PrimaryButton,
  SecondaryButton,
  StatusBadge
} from '@renderer/components/v4'
import type { DataTableColumn } from '@renderer/components/v4'
import AppearanceSettings from './AppearanceSettings'

/**
 * 系统设置（Liquid Glass 液态玻璃版）：
 * 左侧分类：外观设置 / 基本信息 / 数据存储 / 工程资料库 / 备份与恢复；右侧对应设置。
 * 外观设置走渲染层 localStorage（appearanceStore），其余设置沿用既有 IPC 与数据库。
 */

const FIELD = 'v4-input'

/** 已迁移但还没重启时记住新位置，重进设置页也能看到「立即重启」提示 */
const MIGRATION_PENDING_KEY = 'kelde:storage-migration-pending'

function readPendingMigration(): StorageMigrationSummary | null {
  try {
    const raw = window.localStorage.getItem(MIGRATION_PENDING_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StorageMigrationSummary>
    return typeof parsed.newDbPath === 'string' && typeof parsed.newDataDir === 'string'
      ? (parsed as StorageMigrationSummary)
      : null
  } catch {
    return null
  }
}

function storageModeLabel(mode: AppInfo['storageMode']): string {
  if (mode === 'custom') return '自定义位置'
  if (mode === 'portable') return '本机用户目录'
  if (mode === 'legacy') return '默认位置'
  return '—'
}

type SectionKey = 'appearance' | 'basic' | 'storage' | 'library' | 'backup'

const SECTIONS: Array<{ key: SectionKey; label: string; hint: string }> = [
  { key: 'appearance', label: '外观设置', hint: '动态背景、主题与桌面' },
  { key: 'basic', label: '基本信息', hint: '版本与运行日志' },
  { key: 'storage', label: '数据存储', hint: '数据库与数据目录' },
  { key: 'library', label: '工程资料库', hint: '受管资料库说明' },
  { key: 'backup', label: '备份与恢复', hint: '备份、恢复与资料文件' }
]

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toastSuccess('已复制完整路径')
  } catch {
    toastError('复制失败：系统剪贴板不可用')
  }
}

function InfoRow({ label, value, onCopy }: { label: string; value: string; onCopy?: boolean }): JSX.Element {
  return (
    <div className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0">
      <span className="w-[110px] shrink-0 text-[12px] text-secondary">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-primary" title={value}>
        {value || '—'}
      </span>
      {onCopy && value ? (
        <button type="button" className="v4-copy-btn" title="复制完整路径" onClick={() => void copyText(value)}>
          <Copy size={12} aria-hidden="true" />
          复制
        </button>
      ) : null}
    </div>
  )
}

export default function Settings(): JSX.Element {
  const [section, setSection] = useState<SectionKey>('appearance')
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [keepInput, setKeepInput] = useState('30')
  const [offsiteInput, setOffsiteInput] = useState('')
  const [verifyBusyFile, setVerifyBusyFile] = useState<string | null>(null)
  const [verifyResults, setVerifyResults] = useState<Record<string, BackupVerifyResult>>({})
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [pendingRestore, setPendingRestore] = useState<RestoreStatus | null>(null)
  const [inspecting, setInspecting] = useState<{ item: BackupInfo; data: BackupInspect } | null>(null)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [logTail, setLogTail] = useState<AppLogTail | null>(null)
  const [loadingLog, setLoadingLog] = useState(false)
  const [migrateBusy, setMigrateBusy] = useState(false)
  const [migration, setMigration] = useState<StorageMigrationSummary | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const [infoResult, settingsResult] = await Promise.all([window.api.app.info(), window.api.settings.get()])
    if (infoResult.ok) {
      setInfo(infoResult.data)
      const pending = readPendingMigration()
      if (pending && pending.newDbPath === infoResult.data.dbPath) {
        // 已经在用新位置，说明重启已完成，清掉待重启提示
        try {
          window.localStorage.removeItem(MIGRATION_PENDING_KEY)
        } catch {
          /* ignore */
        }
        setMigration(null)
      } else {
        setMigration(pending)
      }
    } else toastError(infoResult.error)
    if (settingsResult.ok) {
      setKeepInput(String(settingsResult.data.backupKeep))
      setOffsiteInput(settingsResult.data.offsiteBackupDir ?? '')
    } else {
      toastError(settingsResult.error)
    }
  }, [])

  const refreshBackups = useCallback(async (): Promise<void> => {
    const [listResult, statusResult] = await Promise.all([window.api.app.backupList(), window.api.app.restoreStatus()])
    if (listResult.ok) setBackups(listResult.data)
    else toastError(listResult.error)
    if (statusResult.ok) setPendingRestore(statusResult.data)
    else toastError(statusResult.error)
  }, [])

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

  useEffect(() => {
    void refresh()
    void refreshBackups()
    void loadLog()
  }, [refresh, refreshBackups, loadLog])

  const runBackup = async (): Promise<void> => {
    setBusy(true)
    const result = await window.api.app.backupNow()
    setBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess(`备份完成：数据库 + ${result.data.fileCount ?? 0} 个资料文件`)
    if (result.data.fileWarning) toastError(`数据库已备份，但资料没有全部复制：${result.data.fileWarning}`)
    if (result.data.mirror) {
      if (result.data.mirror.ok) toastSuccess(`异盘备份已同步：${result.data.mirror.dir}`)
      else toastError(`本地备份成功，但异盘备份失败：${result.data.mirror.error ?? '未知原因'}`)
    }
    await refreshBackups()
  }

  const chooseOffsiteDir = async (): Promise<void> => {
    const picked = await window.api.app.pickOffsiteBackupDir()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const result = await window.api.settings.set({ offsiteBackupDir: picked.data })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setOffsiteInput(result.data.offsiteBackupDir)
    toastSuccess('异盘备份目录已保存')
  }

  const clearOffsiteDir = async (): Promise<void> => {
    const result = await window.api.settings.set({ offsiteBackupDir: '' })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setOffsiteInput(result.data.offsiteBackupDir)
    toastSuccess('已关闭异盘备份')
  }

  const verifyBackup = async (item: BackupInfo): Promise<void> => {
    if (verifyBusyFile) return
    setVerifyBusyFile(item.file)
    try {
      const result = await window.api.app.backupVerify(item.file)
      if (!result.ok) {
        toastError(result.error)
        return
      }
      setVerifyResults((prev) => ({ ...prev, [item.file]: result.data }))
      if (result.data.ok) {
        toastSuccess(`校验通过：数据库 + ${result.data.checkedFiles} 个资料文件（${formatBytes(result.data.checkedBytes)}）`)
      } else {
        toastError(`校验未通过：${result.data.failureCount} 项问题（${result.data.failures[0] ?? '详情见备份列表'}）`)
      }
    } finally {
      setVerifyBusyFile(null)
    }
  }

  const saveBackupKeep = async (): Promise<void> => {
    const keep = Number.parseInt(keepInput, 10)
    if (!Number.isInteger(keep) || keep < 1 || keep > 365) {
      toastError('备份保留份数需为 1 到 365 的整数')
      return
    }
    const result = await window.api.settings.set({ backupKeep: keep })
    if (!result.ok) {
      toastError(result.error)
      return
    }
    toastSuccess('备份保留份数已保存')
  }

  const previewRestore = async (item: BackupInfo): Promise<void> => {
    setRestoreBusy(true)
    const result = await window.api.app.restoreInspect(item.file)
    setRestoreBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setInspecting({ item, data: result.data })
  }

  const scheduleRestore = async (): Promise<void> => {
    if (!inspecting) return
    setRestoreBusy(true)
    const result = await window.api.app.restoreSchedule(inspecting.item.file, inspecting.item.createdAt)
    setRestoreBusy(false)
    if (!result.ok) {
      toastError(result.error)
      return
    }
    setPendingRestore(result.data)
    setInspecting(null)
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
    toastSuccess('已取消恢复')
    await refreshBackups()
  }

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
  }

  const relaunchNow = async (): Promise<void> => {
    const result = await window.api.app.relaunch()
    if (!result.ok) toastError(result.error)
  }

  const migrateStorage = async (): Promise<void> => {
    if (migrateBusy) return
    setMigrateBusy(true)
    try {
      const result = await window.api.app.migrateStorage()
      if (!result.ok) {
        toastError(result.error)
        return
      }
      // 用户在选择文件夹对话框里点了取消
      if (!result.data) return
      setMigration(result.data)
      try {
        window.localStorage.setItem(MIGRATION_PENDING_KEY, JSON.stringify(result.data))
      } catch {
        /* 存不下只影响重进设置页时是否还显示提示 */
      }
      toastSuccess('数据已迁移到新位置，重启后生效')
    } finally {
      setMigrateBusy(false)
    }
  }

  const openPath = async (target: string | undefined): Promise<void> => {
    if (!target) return
    const result = await window.api.app.openPath(target)
    if (!result.ok) toastError(result.error)
  }

  const backupColumns: DataTableColumn<BackupInfo>[] = [
    {
      key: 'file',
      title: '备份文件',
      render: (item) => (
        <span className="block max-w-[260px] truncate font-mono text-[11.5px] text-primary" title={item.file}>
          {item.file}
        </span>
      )
    },
    { key: 'createdAt', title: '时间', width: 134, render: (item) => <span className="whitespace-nowrap text-secondary">{formatDateTime(item.createdAt)}</span> },
    { key: 'sizeBytes', title: '大小', width: 78, render: (item) => <span className="whitespace-nowrap text-secondary">{formatBytes(item.sizeBytes)}</span> },
    { key: 'fileCount', title: '资料文件', width: 80, render: (item) => <span className="whitespace-nowrap text-secondary">{item.fileCount ?? 0} 个</span> },
    {
      key: 'actions',
      title: '操作',
      width: 230,
      render: (item) => {
        const verified = verifyResults[item.file]
        return (
          <span className="inline-flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-3">
              <button type="button" className="v4-link" disabled={restoreBusy} onClick={() => void previewRestore(item)}>
                恢复…
              </button>
              <button type="button" className="v4-link v4-link-muted" disabled={restoreBusy} onClick={() => void copyBackupFiles(item)}>
                复制资料文件
              </button>
              <button
                type="button"
                className="v4-link v4-link-muted"
                disabled={verifyBusyFile !== null}
                onClick={() => void verifyBackup(item)}
              >
                {verifyBusyFile === item.file ? '校验中…' : '校验'}
              </button>
            </span>
            {verified ? (
              <span className={verified.ok ? 'text-[11px] text-tertiary' : 'text-[11px] text-amber-200'}>
                {verified.ok
                  ? `校验通过 · ${verified.checkedFiles} 个资料文件`
                  : `校验失败 · ${verified.failureCount} 项问题：${verified.failures[0] ?? ''}`}
              </span>
            ) : null}
          </span>
        )
      }
    }
  ]

  const navItem = (key: SectionKey, label: string, hint: string): JSX.Element => {
    const active = section === key
    return (
      <button
        key={key}
        type="button"
        onClick={() => setSection(key)}
        className={`flex w-full items-center gap-2 border-l-2 py-2.5 pl-3 pr-2 text-left transition-colors ${
          active
            ? 'border-brand bg-brand-soft font-medium text-brand'
            : 'border-transparent text-secondary hover:bg-surface2 hover:text-primary'
        }`}
      >
        <span className="min-w-0">
          <span className="block text-[13px]">{label}</span>
          <span className="mt-0.5 block truncate text-[11px] text-tertiary">{hint}</span>
        </span>
      </button>
    )
  }

  return (
    <PageContainer>
      <PageTitle title="系统设置" description="外观主题与桌面背景、基本信息、数据存储、工程资料库与备份恢复；所有设置只保存在本机。" />

      <div className="grid items-start gap-5 md:grid-cols-[188px_minmax(0,1fr)]">
        {/* 左侧设置分类 */}
        <aside className="v4-card overflow-hidden py-1.5">
          <nav aria-label="设置分类">{SECTIONS.map((item) => navItem(item.key, item.label, item.hint))}</nav>
        </aside>

        {/* 右侧对应设置 */}
        <div className="min-w-0 space-y-5">
          {section === 'appearance' ? <AppearanceSettings /> : null}

          {section === 'basic' ? (
            <>
              <InfoCard title="版本信息">
                <InfoRow label="程序版本" value={info ? `v${info.version}` : '—'} />
                <InfoRow label="版本说明" value="LCTERA · 冷却塔智能选型与采购方案 V4.0" />
              </InfoCard>

              <InfoCard
                title="运行日志"
                description={logTail?.file ? logTail.file : '最近 200 行运行日志'}
                actions={
                  <>
                    <SecondaryButton size="sm" loading={loadingLog} onClick={() => void loadLog()}>
                      刷新
                    </SecondaryButton>
                    <SecondaryButton size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} onClick={() => void openPath(logTail?.dir)}>
                      打开日志目录
                    </SecondaryButton>
                  </>
                }
              >
                <pre className="max-h-[240px] overflow-auto rounded-[10px] border border-line bg-surface3 p-3 font-mono text-[11px] leading-5 text-secondary">
                  {logTail && logTail.lines.length > 0 ? logTail.lines.join('\n') : '暂无日志'}
                </pre>
              </InfoCard>
            </>
          ) : null}

          {section === 'storage' ? (
            <InfoCard
              title="数据存储"
              description="数据库、数据目录与备份目录的位置；可自行更改存储位置，迁移完成并重启后生效。"
              actions={
                <>
                  <SecondaryButton size="sm" loading={migrateBusy} onClick={() => void migrateStorage()}>
                    更改存储位置
                  </SecondaryButton>
                  <SecondaryButton size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} onClick={() => void openPath(info?.dataDir)}>
                    打开数据目录
                  </SecondaryButton>
                </>
              }
            >
              {migration ? (
                <div className="v4-notice v4-notice-warning mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 break-all">已迁移到新位置：{migration.newDataDir}（重启后生效）</span>
                  <PrimaryButton size="sm" onClick={() => void relaunchNow()}>
                    立即重启
                  </PrimaryButton>
                </div>
              ) : null}
              <InfoRow label="存储模式" value={storageModeLabel(info?.storageMode)} />
              <InfoRow label="数据库文件" value={info?.dbPath ?? ''} onCopy />
              <InfoRow label="数据目录" value={info?.dataDir ?? ''} onCopy />
              <InfoRow label="备份目录" value={info?.backupDir ?? ''} onCopy />
              <div className="mt-3 text-[11.5px] leading-5 text-tertiary">
                更改存储位置：选择新的存放文件夹后，程序会在其中新建「冷却塔平台数据库」「冷却塔平台数据」「冷却塔平台备份」「冷却塔平台临时」四个文件夹，把数据库、资料库和收件箱附件复制过去并逐项校验，重启后生效；原位置的数据会保留，不会自动删除。
              </div>
            </InfoCard>
          ) : null}

          {section === 'library' ? (
            <InfoCard
              title="工程资料库"
              description="工程资料统一使用 KELDE 受管资料库，不再配置本机外部文件夹路径。"
            >
              <div className="space-y-2 text-[12.5px] leading-6 text-secondary">
                <p>
                  在左侧「资料库」导入、整理、预览和下载文件；在「工程资料库 → 配置详情 → 关联资料库」为配置关联资料库文件夹。
                </p>
                <p>
                  旧版本保存的本地路径配置仅作为历史数据保留，不再作为新业务的资料来源，也不会被自动清空。
                </p>
              </div>
            </InfoCard>
          ) : null}

          {section === 'backup' ? (
            <>
              <InfoCard
                title="备份与恢复"
                description="数据库、受管资料库与收件箱附件一起备份；恢复在重启程序后生效，恢复前会先自动生成一份完整的恢复前安全备份。"
                actions={
                  <>
                    <label className="text-[12px] text-secondary" htmlFor="backup-keep">
                      保留份数
                    </label>
                    <input
                      id="backup-keep"
                      className={`${FIELD} v4-input-num`}
                      style={{ width: 72 }}
                      value={keepInput}
                      inputMode="numeric"
                      onChange={(event) => setKeepInput(event.target.value.replace(/[^\d]/g, ''))}
                    />
                    <SecondaryButton size="sm" onClick={() => void saveBackupKeep()}>
                      保存份数
                    </SecondaryButton>
                    <PrimaryButton size="sm" loading={busy} onClick={() => void runBackup()}>
                      立即备份
                    </PrimaryButton>
                  </>
                }
              >
                {pendingRestore ? (
                  <div className="v4-notice v4-notice-warning mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      已安排恢复：{pendingRestore.file}（{formatDateTime(pendingRestore.createdAt)}）；重启后生效
                    </span>
                    <span className="flex gap-2">
                      <SecondaryButton size="sm" disabled={restoreBusy} onClick={() => void cancelPendingRestore()}>
                        取消恢复
                      </SecondaryButton>
                      <PrimaryButton size="sm" onClick={() => void relaunchNow()}>
                        立即重启
                      </PrimaryButton>
                    </span>
                  </div>
                ) : null}

                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-[10px] border border-line bg-surface3 px-3 py-2 text-[12px]">
                  <span className="shrink-0 text-secondary">异盘备份目录</span>
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-primary"
                    title={offsiteInput || '未启用'}
                  >
                    {offsiteInput || '未启用（只在当前盘保存备份）'}
                  </span>
                  <SecondaryButton size="sm" onClick={() => void chooseOffsiteDir()}>
                    选择异盘目录
                  </SecondaryButton>
                  {offsiteInput ? (
                    <SecondaryButton size="sm" onClick={() => void clearOffsiteDir()}>
                      关闭异盘备份
                    </SecondaryButton>
                  ) : null}
                </div>

                <div className="overflow-hidden rounded-[10px] border border-line">
                  <DataTable
                    columns={backupColumns}
                    rows={backups}
                    rowKey={(item) => item.file}
                    density="compact"
                    maxHeight={280}
                    ariaLabel="备份列表"
                    empty={<div className="px-3 py-8 text-center text-[12.5px] text-tertiary">还没有备份，点「立即备份」生成一份</div>}
                  />
                </div>
                <div className="mt-2 text-[11.5px] text-tertiary">
                  完整备份会按保留份数自动清理旧备份；配置异盘目录后每次完整备份会自动同步过去（异盘保留最近 2 份，且必须位于另一块磁盘）。「校验」只读核对数据库和每个资料文件的 SHA-256，不会改动数据。
                </div>
              </InfoCard>
            </>
          ) : null}
        </div>
      </div>

      {/* 恢复确认 */}
      <Modal
        open={inspecting !== null}
        title="确认恢复备份"
        width={520}
        onClose={() => setInspecting(null)}
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => setInspecting(null)}>取消</SecondaryButton>
            <PrimaryButton loading={restoreBusy} onClick={() => void scheduleRestore()}>
              安排恢复（下次启动生效）
            </PrimaryButton>
          </div>
        }
      >
        {inspecting ? (
          <div className="space-y-3 text-[12.5px] text-primary">
            <div className="text-secondary">{inspecting.item.file}</div>
            <div>
              备份时间：{formatDateTime(inspecting.item.createdAt)}
              {inspecting.data.hashVerified ? (
                <span className="ml-2">
                  <StatusBadge tone="success">校验通过</StatusBadge>
                </span>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-[10px] border border-line bg-surface3 p-3">
              <div>单台用料卡：{inspecting.data.summary.cards} 张</div>
              <div>物料明细：{inspecting.data.summary.materials} 条</div>
              <div>旧采购订单：{inspecting.data.summary.orders} 张</div>
              <div>
                资料文件：{inspecting.data.summary.files} 个（{formatBytes(inspecting.data.summary.fileBytes)}）
              </div>
            </div>
            <div className="text-secondary">
              恢复不会立即改动当前数据：点「安排恢复」后，重启程序时才会用这份备份替换数据库和资料库；替换前会自动生成一份完整的恢复前安全备份（数据库 + 受管资料库 + 收件箱附件），可用于回退。
            </div>
          </div>
        ) : null}
      </Modal>
    </PageContainer>
  )
}