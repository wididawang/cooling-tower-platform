import type { Result } from '@shared/result'
import type { ProductStatus } from '@features/products/types'

export interface DashboardProjectBrief {
  id: string
  code: string
  name: string
  customer: string | null
  status: string
  towerType: string | null
  updatedAt: string
}

export interface DashboardProductBrief {
  productCode: string
  modelLabel: string
  productName: string | null
  series: string | null
  nominalTonnage: number
  status: ProductStatus
  actualTotalHeatAreaM2: number | null
  updatedAt: string
}

export interface DashboardDocBrief {
  id: number
  title: string
  category: string
  version: string | null
  status: 'valid' | 'void'
  fileExt: string | null
  fileExists: boolean
  updatedAt: string
}

export interface DashboardStatusBucket {
  status: string
  count: number
}

export interface DashboardProductSeriesBucket {
  name: string
  total: number
  active: number
}

export interface DashboardTrendPoint {
  date: string
  projects: number
  purchase: number
  movements: number
}

export interface DashboardHeatCell {
  date: string
  count: number
}

export interface DashboardInsights {
  trend: DashboardTrendPoint[]
  docHeatmap: DashboardHeatCell[]
  projectStages: DashboardStatusBucket[]
}

export interface DashboardOverview {
  generatedAt: string
  projects: {
    total: number
    activeCount: number
    deliveredCount: number
    byStatus: DashboardStatusBucket[]
    recent: DashboardProjectBrief[]
  }
  products: {
    total: number
    active: number
    disabled: number
    series: DashboardProductSeriesBucket[]
    recent: DashboardProductBrief[]
  }
  documents: {
    total: number
    valid: number
    void: number
    missing: number
    byCategory: { name: string; count: number }[]
    recent: DashboardDocBrief[]
  }
  library: {
    totalFiles: number
    extracted: number
    lastScanAt: string | null
    closed: number
    open: number
    other: number
  }
  backups: {
    count: number
    latestAt: string | null
    latestSizeBytes: number
    latestIncludesFiles: boolean
  }
  purchase: {
    total: number
    recent: { id: string; code: string; model: string; customer: string | null; status: string; updatedAt: string }[]
  }
  materials: {
    total: number
  }
  insights: DashboardInsights
}

export type GlobalSearchGroup = 'project' | 'product' | 'document' | 'library'

export interface GlobalSearchHit {
  group: GlobalSearchGroup
  id: string
  title: string
  subtitle: string
  route: string
}

export interface GlobalSearchResult {
  keyword: string
  total: number
  groups: { group: GlobalSearchGroup; label: string; items: GlobalSearchHit[] }[]
}

export interface DashboardApi {
  overview: () => Promise<Result<DashboardOverview>>
}

export interface SearchApi {
  global: (keyword: string) => Promise<Result<GlobalSearchResult>>
}