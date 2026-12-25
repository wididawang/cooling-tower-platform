export const APP_NAME = 'LCTERA'

export const APP_VERSION = '4.1.0'

/**
 * 本机运行数据的固定落盘位置（内部路径，不随品牌显示名变化，避免丢失现有数据）。
 * 三块分开：程序数据（缓存/日志/界面状态）、数据库、备份。
 */
export const APP_DATA_ROOT = 'G:\\LC\\AI产出\\冷却塔平台数据'
export const APP_DB_DIR = 'G:\\LC\\AI产出\\冷却塔平台数据库'
export const APP_BACKUP_DIR = 'G:\\LC\\AI产出\\冷却塔平台备份'
export const APP_TEMP_DIR = 'G:\\LC\\AI产出\\冷却塔平台临时'

/** 每日备份默认保留份数 */
export const DEFAULT_BACKUP_KEEP = 30

/** 项目目录下的固定子目录（历史资料结构，保留兼容） */
export const PROJECT_SUB_DIRS: readonly string[] = [
  '01_合同与技术方案',
  '02_三维图纸',
  '03_拆解清单',
  '04_CAD切割文件',
  '05_采购清单',
  '06_组装记录',
  '99_归档'
]

/** 项目编号规则：客户简称-年月-流水，只允许中文/字母/数字/短横线 */
export const PROJECT_CODE_PATTERN = /^[A-Za-z0-9\u4e00-\u9fa5-]+$/
export const PROJECT_CODE_MAX_LENGTH = 40