import type { Result } from '@shared/result'

export type GlobalSearchGroup = 'model' | 'config' | 'order'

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

export interface SearchApi {
  global: (keyword: string) => Promise<Result<GlobalSearchResult>>
}