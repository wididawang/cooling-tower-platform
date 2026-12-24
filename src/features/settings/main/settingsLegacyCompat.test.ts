import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  stored: {} as Record<string, string>,
  writes: [] as Array<{ key: string; value: string }>
}))

vi.mock('@features/settings/main/settingsRepo', () => ({
  getAllSettings: () => ({ ...state.stored }),
  setSetting: (key: string, value: string) => {
    state.writes.push({ key, value })
    state.stored[key] = value
  }
}))

import { CHANNELS } from '@shared/channels'
import { getSettings, updateSettings } from './settingsService'

const LEGACY_KEYS = [
  'rootDir',
  'libraryRoot',
  'libraryRoots',
  'cadLibraryDir',
  'inventorDir',
  'materialExportDir',
  'purchaseExportDir',
  'inventoryExportDir'
] as const

beforeEach(() => {
  state.writes = []
  state.stored = {
    rootDir: 'D:/legacy-root',
    libraryRoot: 'G:/legacy-library',
    libraryRoots: JSON.stringify(['G:/legacy-library', 'G:/legacy-extra']),
    cadLibraryDir: 'G:/legacy-cad',
    inventorDir: 'G:/legacy-inventor',
    materialExportDir: 'G:/material',
    purchaseExportDir: 'G:/purchase',
    inventoryExportDir: 'G:/inventory',
    backupKeep: '5'
  }
})

describe('第 10 阶段：外部目录设置停用，历史数据原样保留', () => {
  it('对外 Settings 只保留应用行为参数，不再暴露任何路径字段', () => {
    const settings = getSettings() as unknown as Record<string, unknown>
    for (const key of LEGACY_KEYS) expect(settings[key]).toBeUndefined()
    // 第 11 阶段：新增异盘备份目录（空字符串 = 未启用），仍不暴露任何旧外部资料目录字段
    expect(settings).toEqual({ backupKeep: 5, offsiteBackupDir: '' })
    expect(state.writes).toHaveLength(0)
  })

  it('更新备份保留份数不会清空或改写数据库中的旧路径历史值', async () => {
    const before = { ...state.stored }
    const result = await updateSettings({ backupKeep: 12 })
    expect(result).toEqual({ backupKeep: 12, offsiteBackupDir: '' })
    for (const key of LEGACY_KEYS) expect(state.stored[key]).toBe(before[key])
    expect(state.writes).toEqual([{ key: 'backupKeep', value: '12' }])
  })

  it('异盘备份目录允许设置与清空，其余外部目录字段仍拒绝', async () => {
    const updated = await updateSettings({ offsiteBackupDir: 'D:/LCTERA-offsite' })
    expect(updated.offsiteBackupDir.replaceAll('\\', '/')).toBe('D:/LCTERA-offsite')
    const cleared = await updateSettings({ offsiteBackupDir: '' })
    expect(cleared.offsiteBackupDir).toBe('')
    expect(state.stored.offsiteBackupDir).toBe('')
    await expect(updateSettings({ offsiteBackupDir: 'relative/dir' })).rejects.toThrow(/绝对路径/)
    await expect(updateSettings({ rootDir: 'D:/new-root' } as never)).rejects.toThrow(/外部目录设置已停用/)
  })

  it('外部目录字段出现在 patch 中时被拒绝，不探测、不创建、不写入外部目录', async () => {
    const before = { ...state.stored }
    await expect(updateSettings({ rootDir: 'D:/new-root' } as never)).rejects.toThrow(/外部目录设置已停用/)
    await expect(updateSettings({ cadLibraryDir: 'G:/new-cad' } as never)).rejects.toThrow(/外部目录设置已停用/)
    await expect(updateSettings({ purchaseExportDir: 'G:/new-export' } as never)).rejects.toThrow(
      /外部目录设置已停用/
    )
    for (const key of LEGACY_KEYS) expect(state.stored[key]).toBe(before[key])
    expect(state.writes).toHaveLength(0)
  })
})

describe('第 10 阶段：旧外部路径通道移除与资料库通道保留', () => {
  it('系统设置与工程资料的旧路径选择/扫描/打开通道已移除', () => {
    for (const key of ['pickLibraryRoot', 'pickCadDir', 'pickInventorDir']) {
      expect(key in CHANNELS.settings).toBe(false)
    }
    for (const key of ['pickDir', 'pickFile', 'saveFileBinding', 'scanFileSet', 'checkFileSet', 'openFile', 'openFolder']) {
      expect(key in CHANNELS.engineering).toBe(false)
    }
  })

  it('内置资料库导入/下载/预览/系统打开、Excel 导出、备份恢复与数据迁移通道保留', () => {
    expect(CHANNELS.library.pickImportFiles).toBe('library:pick-import-files')
    expect(CHANNELS.library.importFile).toBe('library:import-file')
    expect(CHANNELS.library.downloadFile).toBe('library:download-file')
    expect(CHANNELS.library.openWithSystem).toBe('library:open-with-system')
    expect(CHANNELS.library.getPreview).toBe('library:get-preview')
    expect(CHANNELS.orders.exportExcel).toBe('orders:export-excel')
    expect(CHANNELS.app.restoreFiles).toBe('app:restoreFiles')
    expect(CHANNELS.app.migrateStorage).toBe('app:migrateStorage')
  })
})