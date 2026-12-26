/**
 * 跨进程契约：只汇总当前界面用到的模块类型。
 * 每个功能的类型在 src/features/<功能>/types.ts。
 */
import type { AppApi, SettingsApi, WallpaperApi } from '@features/settings/types'
import type { EngineeringApi } from '@features/engineering/types'
import type { SelectorApi } from '@features/selector/types'
import type { OrdersApi } from '@features/orders/types'
import type { SearchApi } from '@features/search/types'
import type { LibraryApi } from '@features/library/types'
import type { MaterialImportApi } from '@features/materialImport/types'

export type * from '@features/settings/types'
export type * from '@features/engineering/types'
export type * from '@features/selector/types'
export type * from '@features/orders/types'
export type * from '@features/search/types'
export type * from '@features/library/types'
export type * from '@features/materialImport/types'
export type { Result } from '@shared/result'

export interface Api {
  app: AppApi
  settings: SettingsApi
  wallpaper: WallpaperApi
  search: SearchApi
  engineering: EngineeringApi
  selector: SelectorApi
  orders: OrdersApi
  library: LibraryApi
  materialImport: MaterialImportApi
}

declare global {
  interface Window {
    api: Api
  }
}