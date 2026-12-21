import type { AttachmentCategory, FileKind, LibraryCategory, ProjectStatus } from '@shared/types'

export const APP_NAME = '科尔德冷却设备技术平台'

export const APP_VERSION = '3.0.0'

/**
 * 本机运行数据的固定落盘位置。
 * 三块分开：程序数据（缓存/日志/界面状态）、数据库、备份，避免数据库和缓存混在一起。
 * 这些路径只给主进程用；渲染层通过 app.info 读取展示。
 */
export const APP_DATA_ROOT = 'G:\\LC\\AI产出\\冷却塔平台数据'
export const APP_DB_DIR = 'G:\\LC\\AI产出\\冷却塔平台数据库'
export const APP_BACKUP_DIR = 'G:\\LC\\AI产出\\冷却塔平台备份'
export const APP_TEMP_DIR = 'G:\\LC\\AI产出\\冷却塔平台临时'

/** 资料根目录默认值，用户可在设置页改成共享盘或别的盘 */
export const DEFAULT_ROOT_DIR = 'G:\\LC\\AI产出\\冷却塔资料'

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

/** 资料库默认根目录：既有文件都放这儿，界面只读不搬 */
export const DEFAULT_LIBRARY_ROOT = 'G:\\lc'

/** 索引时按目录名直接跳过的目录（备份、依赖、缓存），避免几十万条噪音 */
export const LIBRARY_SKIP_DIR_NAMES: readonly string[] = [
  'OldVersions',
  'node_modules',
  '.git',
  '.svn',
  '.dsh',
  '.idea',
  '$RECYCLE.BIN',
  'System Volume Information'
]

/** 按相对路径跳过的目录：装程序的、跑脚本的、聊天软件的数据 */
export const LIBRARY_SKIP_REL_PATHS: readonly string[] = [
  'DB',
  'ps',
  'AI产出\\冷却塔技术平台',
  'AI产出\\资料索引',
  'AI产出\\生活规划',
  'AI产出\\人生规划',
  'AI产出\\餐饮台账',
  'AI产出\\_deps',
  'AI产出\\_deps.bak-20261202',
  'AI产出\\_tmp_piptest'
]

/** 这些后缀是软件运行时垃圾（锁文件、语言包、缩略图、日志），不进索引 */
export const LIBRARY_SKIP_FILE_SUFFIXES: readonly string[] = [
  '.lck',
  '.dwl',
  '.dwl2',
  '.pak',
  '.thumb',
  '.db-wal',
  '.db-shm',
  '.tmp',
  '.log'
]

export const LIBRARY_SKIP_FILE_NAMES: readonly string[] = ['desktop.ini', 'thumbs.db']

/** 文件大小上限：超过就不索引（多为镜像、视频工程，界面里查也没用） */
export const LIBRARY_MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024

export const LIBRARY_CATEGORIES: readonly LibraryCategory[] = ['closed', 'open', 'other']

export function isLibraryCategory(value: string): value is LibraryCategory {
  return LIBRARY_CATEGORIES.some((item) => item === value)
}

export const LIBRARY_CATEGORY_LABELS: Record<LibraryCategory, string> = {
  closed: '闭式冷却塔',
  open: '开式冷却塔',
  other: '未分类'
}

/**
 * 自动归类规则：文件夹名、文件名里带“闭式/闭塔/闭路”算闭式，
 * 带“开式/开塔”算开式，其余留未分类等人工归。
 * 只认词组不认单字，避免“开启”“开头”这类词误判。
 */
const CLOSED_KEYWORDS = ['闭式', '闭塔', '闭路', '闭式塔', '闭合式']
const OPEN_KEYWORDS = ['开式', '开塔', '开敞式', '开式塔']

export function guessLibraryCategory(relativePath: string): LibraryCategory {
  const text = relativePath.toLowerCase()
  if (CLOSED_KEYWORDS.some((keyword) => text.includes(keyword))) return 'closed'
  if (OPEN_KEYWORDS.some((keyword) => text.includes(keyword))) return 'open'
  return 'other'
}

/** 项目文件窗口的类型顺序，界面按这个顺序排 */
export const FILE_KINDS: readonly FileKind[] = [
  'inventor',
  'cad',
  'sheet',
  'doc',
  'pdf',
  'image',
  'model3d',
  'archive',
  'other'
]

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  inventor: 'Inventor',
  cad: 'CAD',
  sheet: '表格',
  doc: 'Word',
  pdf: 'PDF',
  image: '图片',
  model3d: '三维模型',
  archive: '压缩包',
  other: '其他'
}

/** 后缀 -> 类型。Inventor 的 ipt/iam/idw/ipn 单独拎出来，和 CAD 的 dwg/dxf 分开 */
const FILE_KIND_BY_EXT: Record<string, FileKind> = {
  ipt: 'inventor',
  iam: 'inventor',
  idw: 'inventor',
  ipn: 'inventor',
  ipj: 'inventor',
  ide: 'inventor',
  dwg: 'cad',
  dxf: 'cad',
  dwt: 'cad',
  dgn: 'cad',
  xlsx: 'sheet',
  xls: 'sheet',
  xlsm: 'sheet',
  csv: 'sheet',
  et: 'sheet',
  doc: 'doc',
  docx: 'doc',
  wps: 'doc',
  rtf: 'doc',
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  bmp: 'image',
  gif: 'image',
  tif: 'image',
  tiff: 'image',
  webp: 'image',
  stp: 'model3d',
  step: 'model3d',
  igs: 'model3d',
  iges: 'model3d',
  x_t: 'model3d',
  sldprt: 'model3d',
  sldasm: 'model3d',
  '3dm': 'model3d',
  obj: 'model3d',
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  gz: 'archive'
}

export function classifyFileKind(ext: string | null): FileKind {
  if (!ext) return 'other'
  return FILE_KIND_BY_EXT[ext.toLowerCase().replace('.', '')] ?? 'other'
}

export function isFileKind(value: string): value is FileKind {
  return FILE_KINDS.some((item) => item === value)
}

/**
 * 智能检索的关键词变体：输入 100T 时，同时认 100t、100-T、100_T、100吨，
 * 免得用户记不清文件名里到底写的是哪一种。
 */
export function searchKeywordVariants(keyword: string): string[] {
  const base = keyword.trim()
  if (!base) return []
  const variants = new Set<string>([base])
  const matched = /^(\d+(?:\.\d+)?)\s*[Tt]$/.exec(base)
  if (matched) {
    const number = matched[1]
    variants.add(`${number}T`)
    variants.add(`${number}吨`)
    variants.add(`${number}-T`)
    variants.add(`${number}_T`)
    variants.add(`${number}T-`)
  }
  return [...variants]
}
