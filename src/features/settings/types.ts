import type { Result } from '@shared/result'

/** 设置：资料根目录、备份、应用信息 */

export interface AppInfo {
  version: string
  dbPath: string
  dataDir: string
  backupDir: string
  rootDir: string
}

export interface BackupInfo {
  file: string
  sizeBytes: number
  createdAt: string
}

/** 备份里实际有多少业务数据：恢复前让用户看清会回到什么状态 */
export interface BackupSummary {
  cards: number
  materials: number
  orders: number
}

export interface BackupInspect {
  file: string
  sizeBytes: number
  summary: BackupSummary
}

/** 已安排、但还没生效的恢复任务：下次启动时替换数据库 */
export interface RestoreStatus {
  file: string
  sizeBytes?: number
  summary?: BackupSummary
  createdAt: string
  requestedAt: string
}

export interface Settings {
  rootDir: string
  backupKeep: number
  /** 资料库的第一个来源目录（兼容旧配置，等于 libraryRoots[0]） */
  libraryRoot: string
  /** 资料库索引的来源目录，可多个；文件始终留在原地 */
  libraryRoots: string[]
  /** 单台用料 Excel 的保存目录：每个塔型一个文件 */
  materialExportDir: string
  /** 采购清单 Excel 的保存目录：每张单一个文件，保存清单后自动导出到这里 */
  purchaseExportDir: string
  /** 库存材料 Excel 的保存目录：导出时写到这里，默认 G:\LC\AI产出\库存材料库 */
  inventoryExportDir: string
  /** CAD 图纸库：拖入/添加的 dwg/dxf 复制到这里，卡片登记副本，默认 G:\LC\AI产出\CAD图纸库 */
  cadLibraryDir: string
}

export type SettingsPatch = Partial<Settings>

/** 在线识别配置：接口地址/模型/密钥，密钥只回传 hasKey，不把明文给渲染层 */
export interface AiSettings {
  enabled: boolean
  /** OpenAI 兼容接口的 base url，例如 https://api.deepseek.com/v1 */
  baseUrl: string
  model: string
  /** 是否已保存密钥（解密只在主进程做） */
  hasKey: boolean
  timeoutSec: number
}

export interface AiSettingsPatch {
  enabled?: boolean
  baseUrl?: string
  model?: string
  /** 传空字符串表示清除；不传表示保持原密钥 */
  apiKey?: string
  timeoutSec?: number
}

export interface AiTestResult {
  reply: string
  latencyMs: number
  model: string
}

export interface AiApi {
  get: () => Promise<Result<AiSettings>>
  set: (patch: AiSettingsPatch) => Promise<Result<AiSettings>>
  /** 用已保存的配置发一句最小请求，验证地址/模型/密钥 */
  test: () => Promise<Result<AiTestResult>>
}

/** 运行日志尾部：设置页「运行日志」里直接看，出问题时方便把最后几行发给维护的人 */
export interface AppLogTail {
  dir: string
  /** 最近一天的日志文件名，没有日志时为空串 */
  file: string
  lines: string[]
}

export interface AppApi {
  info: () => Promise<Result<AppInfo>>
  backupNow: () => Promise<Result<BackupInfo>>
  backupList: () => Promise<Result<BackupInfo[]>>
  /** 只检查备份内容，不安排恢复 */
  restoreInspect: (file: string) => Promise<Result<BackupInspect>>
  /** 安排下次启动时从该备份恢复（当前不会立刻改动数据） */
  restoreSchedule: (file: string, createdAt?: string) => Promise<Result<RestoreStatus>>
  restoreCancel: () => Promise<Result<void>>
  restoreStatus: () => Promise<Result<RestoreStatus | null>>
  /** 重启应用，让已安排的恢复生效 */
  relaunch: () => Promise<Result<void>>
  openPath: (absPath: string) => Promise<Result<void>>
  /** 读最近 200 行运行日志（跨今天和昨天两个文件） */
  logTail: (lines?: number) => Promise<Result<AppLogTail>>
  /** 关窗前的落库请求，返回取消监听的函数 */
  onBeforeClose: (callback: () => void) => () => void
  /** 落库完成，告诉主进程可以关窗了 */
  flushDone: () => void
}

export interface SettingsApi {
  get: () => Promise<Result<Settings>>
  set: (patch: SettingsPatch) => Promise<Result<Settings>>
  pickRootDir: () => Promise<Result<string | null>>
  pickLibraryRoot: () => Promise<Result<string | null>>
  pickMaterialDir: () => Promise<Result<string | null>>
  pickPurchaseDir: () => Promise<Result<string | null>>
  pickInventoryDir: () => Promise<Result<string | null>>
  pickCadDir: () => Promise<Result<string | null>>
}
