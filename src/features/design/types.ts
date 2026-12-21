import type { Result } from '@shared/result'

/** 承插弯头生成参数（单位 mm） */
export interface DesignElbowInput {
  /** 外径 */
  od: number
  /** 本体壁厚 */
  wall: number
  /** 中心线弯曲半径 */
  rb: number
  /** 两端直段 */
  leg: number
  /** 承口内径 */
  sockD: number
  /** 承插深度 */
  sockDepth: number
  /** 输出 .ipt 路径；不传就落到默认输出目录 */
  outPath?: string
}

export interface DesignBuildResult {
  outPath: string
  /** 建模内核逐行日志，界面直接铺开显示 */
  lines: string[]
}

/** 从项目文件夹扫出来的一个节点 */
export interface DesignNode {
  name: string
  kind: 'assembly' | 'part'
  sizeBytes: number
  modifiedAt: string
  /** 1 = 顶层 .iam，2 = 子文件夹里的 .iam/.ipt */
  level: 1 | 2
}

export interface DesignProjectScan {
  dir: string
  assemblies: number
  parts: number
  nodes: DesignNode[]
  scannedAt: string
}

/** 零件库里一个塔型的概况 */
export interface LibraryTower {
  tower: string
  top: string
  parts: number
  assemblies: number
  /** 单台零件总件数（按装配树累加） */
  itemCount: number
  /** 单台总重 kg，取不到为 null */
  weightKg: number | null
}

export interface LibraryBomRow {
  name: string
  category: string
  material: string
  spec: string
  partNo: string
  unitQty: number
  unitWeightKg: number | null
  unitVolumeCm3: number | null
  totalQty: number
  totalWeightKg: number | null
}

export interface LibraryProjectInput {
  tower: string
  qty: number
  /** 输出目录；不传就落到 G:\lc\AI产出\项目\塔型×台数台 */
  outDir?: string
}

export interface LibraryProjectResult {
  outDir: string
  units: string[]
  topFile: string
  bomPath: string
  rows: LibraryBomRow[]
  unitWeightKg: number
  totalWeightKg: number
  qty: number
  logs: string[]
}

export interface DesignApi {
  buildElbow: (input: DesignElbowInput) => Promise<Result<DesignBuildResult>>
  scanProject: (dir?: string) => Promise<Result<DesignProjectScan>>
  pickProjectDir: () => Promise<Result<string | null>>
  openPath: (absPath: string) => Promise<Result<void>>
  /** 选需求材料（图片 / 表格 / 文本） */
  pickRequirementFiles: () => Promise<Result<string[]>>
  /** 读材料 → 抽取弯头参数与塔型信息，只回填、不落库 */
  importRequirement: (paths: string[]) => Promise<Result<DesignParsedRequirement>>
  /** 列出零件库里可用的塔型 */
  listLibraryTowers: () => Promise<Result<LibraryTower[]>>
  /** 按「塔型 + 台数」生成项目结构（每台一份总装 + 零件需求清单） */
  generateLibraryProject: (input: LibraryProjectInput) => Promise<Result<LibraryProjectResult>>
  /** 选项目输出目录 */
  pickLibraryOutDir: () => Promise<Result<string | null>>
}

export type ElbowParamKey = 'od' | 'wall' | 'rb' | 'leg' | 'sockD' | 'sockDepth'

/** 识别结果：拿不准的字段一律不回填，交给用户核对 */
export interface DesignParsedRequirement {
  files: string[]
  elbow: Partial<Record<ElbowParamKey, number>>
  /** 型号 / 标准，如 PVC-U De160 DN150 GB/T 10002.2 */
  spec: string
  tower: { model?: string; tonnage?: string; plate?: string; size?: string }
  notes: string[]
  raw: string
  /** true = 走了在线模型；false = 只做了本地文字提取 */
  usedAi: boolean
}
