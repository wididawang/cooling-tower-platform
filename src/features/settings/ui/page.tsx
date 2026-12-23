import { useCallback, useEffect, useState } from 'react'
import { Copy, FolderOpen } from 'lucide-react'
import type {
  AppInfo,
  AppLogTail,
  BackupInfo,
  BackupInspect,
  RestoreStatus,
  Settings as SettingsData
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

type SectionKey = 'appearance' | 'basic' | 'storage' | 'library' | 'backup'

const SECTIONS: Array<{ key: SectionKey; label: string; hint: string }> = [
  { key: 'appearance', label: '外观设置', hint: '动态背景、主题与桌面' },
  { key: 'basic', label: '基本信息', hint: '版本与运行日志' },
  { key: 'storage', label: '数据存储', hint: '数据库与数据目录' },
  { key: 'library', label: '工程资料库', hint: '资料库 / CAD / Inventor 目录' },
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
  const [settings, setSettings] = useState<SettingsData | null>(null)
  const [busy, setBusy] = useState(false)
  const [keepInput, setKeepInput] = useState('30')
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [pendingRestore, setPendingRestore] = useState<RestoreStatus | null>(null)
  const [inspecting, setInspecting] = useState<{ item: BackupInfo; data: BackupInspect } | null>(null)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [logTail, setLogTail] = useState<AppLogTail | null>(null)
  const [loadingLog, setLoadingLog] = useState(false)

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

  const pickLibraryRoot = async (): Promise<void> => {
    const picked = await window.api.settings.pickLibraryRoot()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const saved = await window.api.settings.set({ libraryRoot: picked.data })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('资料库根目录已保存')
  }

  const pickCadDir = async (): Promise<void> => {
    const picked = await window.api.settings.pickCadDir()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const saved = await window.api.settings.set({ cadLibraryDir: picked.data })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('CAD 目录已保存')
  }

  const pickInventorDir = async (): Promise<void> => {
    const picked = await window.api.settings.pickInventorDir()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (!picked.data) return
    const saved = await window.api.settings.set({ inventorDir: picked.data })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('Inventor 模型目录已保存')
  }

  const clearInventorDir = async (): Promise<void> => {
    const saved = await window.api.settings.set({ inventorDir: '' })
    if (!saved.ok) {
      toastError(saved.error)
      return
    }
    setSettings(saved.data)
    toastSuccess('Inventor 模型目录已清除')
  }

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
    await refreshBackups()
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
    setSettings(result.data)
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
      width: 150,
      render: (item) => (
        <span className="inline-flex items-center gap-3">
          <button type="button" className="v4-link" disabled={restoreBusy} onClick={() => void previewRestore(item)}>
            恢复…
          </button>
          <button type="button" className="v4-link v4-link-muted" disabled={restoreBusy} onClick={() => void copyBackupFiles(item)}>
            复制资料文件
          </button>
        </span>
      )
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
                <InfoRow label="版本说明" value="KELDE 科尔德 · 冷却塔智能选型与采购方案 V4.0" />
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
              description="数据库文件与数据目录位置；迁移数据位置请使用既有存储迁移流程，避免直接改目录。"
              actions={
                <SecondaryButton size="sm" icon={<FolderOpen size={13} aria-hidden="true" />} onClick={() => void openPath(info?.dataDir)}>
                  打开数据目录
                </SecondaryButton>
              }
            >
              <InfoRow label="数据库文件" value={info?.dbPath ?? ''} onCopy />
              <InfoRow label="数据目录" value={info?.dataDir ?? ''} onCopy />
              <InfoRow label="备份目录" value={info?.backupDir ?? ''} onCopy />
            </InfoCard>
          ) : null}

          {section === 'library' ? (
            <InfoCard title="工程资料库" description="资料库、CAD 与 Inventor 目录；只读引用原始文件，不复制、不改动。">
              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[12px] font-medium text-secondary">资料库根目录</span>
                    <SecondaryButton size="sm" onClick={() => void pickLibraryRoot()}>
                      选择目录
                    </SecondaryButton>
                  </div>
                  <div className="v4-path rounded-[10px] border border-line bg-surface3 px-3 py-2">
                    <span className="v4-path-text" title={settings?.libraryRoot || undefined}>
                      {settings?.libraryRoot || '未设置'}
                    </span>
                    {settings?.libraryRoot ? (
                      <button type="button" className="v4-copy-btn" title="复制完整路径" onClick={() => void copyText(settings.libraryRoot)}>
                        <Copy size={12} aria-hidden="true" />
                        复制
                      </button>
                    ) : null}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[12px] font-medium text-secondary">CAD 目录</span>
                    <SecondaryButton size="sm" onClick={() => void pickCadDir()}>
                      选择目录
                    </SecondaryButton>
                  </div>
                  <div className="v4-path rounded-[10px] border border-line bg-surface3 px-3 py-2">
                    <span className="v4-path-text" title={settings?.cadLibraryDir || undefined}>
                      {settings?.cadLibraryDir || '未设置'}
                    </span>
                    {settings?.cadLibraryDir ? (
                      <button type="button" className="v4-copy-btn" title="复制完整路径" onClick={() => void copyText(settings.cadLibraryDir)}>
                        <Copy size={12} aria-hidden="true" />
                        复制
                      </button>
                    ) : null}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[12px] font-medium text-secondary">Inventor 目录</span>
                    <div className="flex gap-2">
                      <SecondaryButton size="sm" onClick={() => void pickInventorDir()}>
                        选择目录
                      </SecondaryButton>
                      {settings?.inventorDir ? (
                        <SecondaryButton size="sm" onClick={() => void clearInventorDir()}>
                          清除
                        </SecondaryButton>
                      ) : null}
                    </div>
                  </div>
                  <div className="v4-path rounded-[10px] border border-line bg-surface3 px-3 py-2">
                    <span className="v4-path-text" title={settings?.inventorDir || undefined}>
                      {settings?.inventorDir || '未设置（只读引用，不复制文件）'}
                    </span>
                    {settings?.inventorDir ? (
                      <button type="button" className="v4-copy-btn" title="复制完整路径" onClick={() => void copyText(settings.inventorDir)}>
                        <Copy size={12} aria-hidden="true" />
                        复制
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </InfoCard>
          ) : null}

          {section === 'backup' ? (
            <>
              <InfoCard
                title="备份与恢复"
                description="数据库备份与资料文件一起保存；恢复在重启程序后生效，恢复前会先自动备份当前数据。"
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
                  备份文件会按保留份数自动清理旧备份；恢复不会改动磁盘上的 CAD / Inventor 原始文件。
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
              恢复不会立即改动当前数据：点「安排恢复」后，重启程序时才会用这份备份替换数据库；当前数据会先自动备份。
            </div>
          </div>
        ) : null}
      </Modal>
    </PageContainer>
  )
}