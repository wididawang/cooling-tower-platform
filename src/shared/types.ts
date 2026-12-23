/**
 * 跨进程契约：这里只做“汇总 + 组合”，不再定义具体业务类型。
 * 每个功能的类型都在 src/features/<功能>/types.ts，改哪个功能就改哪个文件夹。
 */
import type { AttachmentApi, DrawingApi, ProjectApi } from '@features/project/types'
import type { LibraryApi } from '@features/library/types'
import type { CoolingProductApi } from '@features/products/types'
import type { DocumentsApi } from '@features/documents/types'
import type { DashboardApi, SearchApi } from '@features/dashboard/types'
import type { WorkspaceApi } from '@features/workspace/types'
import type { AppApi, AiApi, SettingsApi } from '@features/settings/types'
import type { MaterialApi, PurchaseApi } from '@features/purchase/types'
import type { InventoryApi } from '@features/inventory/types'
import type { DesignApi } from '@features/design/types'
import type { WorkcenterApi } from '@features/workcenter/types'
import type { BusinessApi } from '@features/business/types'
import type { EngineeringApi } from '@features/engineering/types'
import type { SelectorApi } from '@features/selector/types'
import type { OrdersApi } from '@features/orders/types'

export type * from '@features/project/types'
export type * from '@features/workcenter/types'
export type * from '@features/business/types'
export type * from '@features/library/types'
export type * from '@features/products/types'
export type * from '@features/documents/types'
export type * from '@features/dashboard/types'
export type * from '@features/workspace/types'
export type * from '@features/settings/types'
export type * from '@features/purchase/types'
export type * from '@features/inventory/types'
export type * from '@features/design/types'
export type * from '@features/engineering/types'
export type * from '@features/selector/types'
export type * from '@features/orders/types'
export type { Result } from '@shared/result'

export interface Api {
  app: AppApi
  project: ProjectApi
  attachment: AttachmentApi
  drawing: DrawingApi
  settings: SettingsApi
  ai: AiApi
  library: LibraryApi
  product: CoolingProductApi
  documents: DocumentsApi
  dashboard: DashboardApi
  search: SearchApi
  workspace: WorkspaceApi
  material: MaterialApi
  engineering: EngineeringApi
  selector: SelectorApi
  orders: OrdersApi
  purchase: PurchaseApi
  inventory: InventoryApi
  design: DesignApi
  workcenter: WorkcenterApi
  business: BusinessApi
}

declare global {
  interface Window {
    api: Api
  }
}