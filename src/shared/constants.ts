import type { AttachmentCategory, ProjectStatus } from './types'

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

/** 归档目录：附件"删除"只是移动到这里并按时间戳改名，不真删 */
export const ARCHIVE_DIR = '99_归档'

/** 附件分类，顺序即界面上的分组顺序 */
export const ATTACHMENT_CATEGORIES: readonly AttachmentCategory[] = [
  'contract',
  'scheme',
  'drawing3d',
  'cad',
  'excel',
  'photo',
  'other'
]

export const ATTACHMENT_CATEGORY_LABELS: Record<AttachmentCategory, string> = {
  contract: '合同',
  scheme: '技术方案',
  drawing3d: '三维图纸',
  cad: 'CAD 切割文件',
  excel: '拆解清单',
  photo: '照片',
  other: '其它'
}

/** 分类与项目子目录的固定映射，决定上传的文件落到哪里 */
export const ATTACHMENT_CATEGORY_DIRS: Record<AttachmentCategory, string> = {
  contract: '01_合同与技术方案',
  scheme: '01_合同与技术方案',
  drawing3d: '02_三维图纸',
  cad: '04_CAD切割文件',
  excel: '03_拆解清单',
  photo: '06_组装记录',
  other: ARCHIVE_DIR
}

export function isAttachmentCategory(value: string): value is AttachmentCategory {
  return ATTACHMENT_CATEGORIES.some((item) => item === value)
}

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
