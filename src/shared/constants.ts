import type { ProjectStatus } from './types'

export const APP_NAME = '冷却塔技术平台'

export const APP_VERSION = '0.1.0'

/** 资料根目录默认值，用户可在设置页改成共享盘或别的盘 */
export const DEFAULT_ROOT_DIR = 'D:\\冷却塔资料'

/** 每日备份默认保留份数 */
export const DEFAULT_BACKUP_KEEP = 30

/** 单个项目目录下的固定子目录，改名会牵动历史资料，慎动 */
export const PROJECT_SUB_DIRS: readonly string[] = [
  '01_合同与技术方案',
  '02_三维图纸',
  '03_拆解清单',
  '04_CAD切割文件',
  '05_采购清单',
  '06_组装记录',
  '99_归档'
]

export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  '设计中',
  '切割中',
  '组装中',
  '已交付',
  '已暂停'
]

export function isProjectStatus(value: string): value is ProjectStatus {
  return PROJECT_STATUSES.some((item) => item === value)
}

/** 项目编号规则：客户简称-年月-流水，只允许中文/字母/数字/短横线 */
export const PROJECT_CODE_PATTERN = /^[A-Za-z0-9\u4e00-\u9fa5-]+$/

export const PROJECT_CODE_MAX_LENGTH = 40
