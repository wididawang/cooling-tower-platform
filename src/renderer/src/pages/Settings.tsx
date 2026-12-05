import { useCallback, useEffect, useState } from 'react'
import type { AppInfo, Settings as SettingsData } from '../../../shared/types'
import { toastError, toastSuccess } from '../store/toastStore'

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
  const [savingKeep, setSavingKeep] = useState(false)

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
  }, [refresh])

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

  return (
    <div className="flex max-w-[860px] flex-col gap-4">
      <h1 className="text-[15px] font-semibold text-slate-800">设置</h1>

      <div className="card px-4 py-3">
        <div className="mb-2 text-[13px] font-medium text-slate-700">项目资料根目录</div>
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
      </div>

      <div className="card px-4 py-3">
        <div className="mb-2 text-[13px] font-medium text-slate-700">资料库根目录</div>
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
      </div>

      <div className="card px-4 py-3">
        <div className="mb-2 text-[13px] font-medium text-slate-700">自动备份</div>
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
      </div>

      <div className="card px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-medium text-slate-700">数据与版本</span>
          <button type="button" className="btn" onClick={() => void openDataDir()}>
            打开数据目录
          </button>
        </div>
        <InfoRow label="平台版本" value={info ? `v${info.version}` : '—'} />
        <InfoRow label="数据目录" value={info?.dataDir ?? '—'} />
        <InfoRow label="数据库文件" value={info?.dbPath ?? '—'} />
        <InfoRow label="备份目录" value={info?.backupDir ?? '—'} />
      </div>
    </div>
  )
}
