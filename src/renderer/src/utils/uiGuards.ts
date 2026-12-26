/**
 * 界面防误导的纯逻辑：确认框分级、CAD 冲突判定、异常分组与跳转目标。
 * 抽成纯函数是为了能单测（vitest node 环境无 DOM），页面只负责渲染。
 */

/** 确认框三级：普通（可逆）/ 谨慎（影响当前草稿）/ 危险（删除、取消等难恢复） */
export type ConfirmLevel = 'normal' | 'caution' | 'danger'

export interface ConfirmLevelMeta {
  /** 主按钮色调 */
  tone: 'default' | 'danger'
  /** 打开时初始焦点：危险操作落在「取消」，防回车误触 */
  initialFocus: 'confirm' | 'cancel'
  /** 等级徽章文案，普通级不显示 */
  badge: string | null
}

export function confirmLevelMeta(level: ConfirmLevel | undefined): ConfirmLevelMeta {
  switch (level) {
    case 'danger':
      return { tone: 'danger', initialFocus: 'cancel', badge: '危险操作' }
    case 'caution':
      return { tone: 'default', initialFocus: 'cancel', badge: '请确认影响' }
    default:
      return { tone: 'default', initialFocus: 'confirm', badge: null }
  }
}

/**
 * CAD 同名多版本冲突判定，与主进程 selectorService 的 LIBRARY_FILE_CONFLICT 同口径：
 * 文件名去空格、不区分大小写后重名即冲突。选型页不能把冲突显示成绿色正常。
 */
export function cadConflictNames(fileNames: string[]): string[] {
  const byName = new Map<string, number>()
  for (const name of fileNames) {
    const key = name.trim().toLowerCase()
    if (!key) continue
    byName.set(key, (byName.get(key) ?? 0) + 1)
  }
  return [...byName.entries()].filter(([, count]) => count > 1).map(([name]) => name)
}

export interface IssueLike {
  level: 'error' | 'warn'
  code: string
  message: string
}

export function groupIssues<T extends IssueLike>(issues: T[]): { errors: T[]; warns: T[] } {
  return {
    errors: issues.filter((issue) => issue.level === 'error'),
    warns: issues.filter((issue) => issue.level === 'warn')
  }
}

/**
 * 异常一键跳补资料的目标页：图纸类去资料库，用料/型号类去工程资料库。
 * 无法定位来源的异常返回 null，不给假跳转。
 */
export function issueFixRoute(code: string): { to: string; label: string } | null {
  if (code.startsWith('LIBRARY_')) return { to: '/library', label: '去资料库处理' }
  if (code.startsWith('QTY_') || code.startsWith('MATERIAL_') || code.startsWith('MODEL_')) {
    return { to: '/engineering', label: '去工程资料库补资料' }
  }
  return null
}

/** 订单导出状态标注：草稿导出的文件夹不是正式交付物，必须一眼能分清 */
export function exportStatusLabel(orderStatus: string): string {
  return orderStatus === 'confirmed' ? '正式导出（已确认订单快照）' : '草稿导出（未确认，仅供核对）'
}
