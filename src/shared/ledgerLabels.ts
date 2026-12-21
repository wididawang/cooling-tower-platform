/** 售后工单与质量检验的状态中文名：页面、Excel 导出、打印台账共用一份，避免口径不一致 */
export const WORK_ORDER_STATUS_LABEL: Record<string, string> = {
  open: '待处理',
  in_progress: '维修中',
  reviewing: '待复核',
  closed: '已关闭'
}

export const QUALITY_STATUS_LABEL: Record<string, string> = {
  planned: '检验计划',
  in_progress: '检验中',
  failed: '不合格',
  rectifying: '整改中',
  rechecking: '待复验',
  closed: '已关闭'
}

/** 状态变更写入事件日志的动作名：写事件与统计识别“关闭事件”共用一份，改文案不会静默失效 */
export const WORK_ORDER_ACTION: Record<'open' | 'in_progress' | 'reviewing' | 'closed', string> = {
  open: '创建服务工单',
  in_progress: '开始维修',
  reviewing: '提交复核',
  closed: '关闭工单'
}

export const QUALITY_ACTION: Record<'planned' | 'in_progress' | 'failed' | 'rectifying' | 'rechecking' | 'closed', string> = {
  planned: '创建检验计划',
  in_progress: '开始检验',
  failed: '判定不合格',
  rectifying: '进入整改',
  rechecking: '提交复验',
  closed: '关闭检验'
}

/** 历史动作兼容名单：只放确实出现过的旧文案，旧数据写事件与统计识别共用；新增未知动作不会被静默当成已知 */
export const LEGACY_WORK_ORDER_CLOSE_ACTIONS: readonly string[] = ['关闭']
export const LEGACY_QUALITY_CLOSE_ACTIONS: readonly string[] = []