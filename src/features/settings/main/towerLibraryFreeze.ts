import { AppError } from '@main/utils/result'

/**
 * Skill 写回冻结（订单自动化流水线试点）：
 * 数据库为唯一权威源，Skill（towers.json）只读、降为导出视图；
 * 试点期间禁止应用内写回，避免 configurationName 等旧配置语义污染型号级数据。
 * 读路径（towerLibraryStatus）不受影响。
 */
export const TOWER_LIBRARY_SAVE_FROZEN_MESSAGE =
  'Skill 写回已冻结：数据库为唯一权威源，Skill 只读（导出视图）。资料变更请走待审核入库流程，不要直接写回 Skill。'

export function rejectTowerLibrarySave(): never {
  throw new AppError(TOWER_LIBRARY_SAVE_FROZEN_MESSAGE)
}
