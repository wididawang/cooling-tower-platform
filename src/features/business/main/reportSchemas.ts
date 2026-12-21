import { z } from 'zod'
import { REPORT_METRICS_BY_KIND } from '@shared/ledgerFilter'

const reportDateFields = {
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()
}

/** 报表汇总/导出筛选校验：导出 kind 只开放质量/工单；metric 必须带 kind 且配套；now 可选，缺省按调用时刻 */
export const reportFilterSchema = z
  .object({
    ...reportDateFields,
    kind: z.enum(['quality', 'workorder']).optional(),
    metric: z.enum(['total', 'open', 'failed', 'closed', 'revisitDue', 'equipment']).optional(),
    now: z.string().datetime().optional()
  })
  .superRefine((value, ctx) => {
    if (value.metric && !value.kind) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['kind'], message: '传入 metric 时必须同时传 kind' })
      return
    }
    if (value.metric && value.kind && !REPORT_METRICS_BY_KIND[value.kind].includes(value.metric)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['metric'], message: `metric ${value.metric} 不适用于 ${value.kind}` })
    }
  })
  .optional()

/** 报表明细校验：kind 可含 equipment；metric 配套校验；now 固定“今天”边界 */
export const reportDetailSchema = z
  .object({
    kind: z.enum(['quality', 'workorder', 'equipment']),
    metric: z.enum(['total', 'open', 'failed', 'closed', 'revisitDue', 'equipment']).optional(),
    ...reportDateFields,
    now: z.string().datetime().optional()
  })
  .superRefine((value, ctx) => {
    const allowed = REPORT_METRICS_BY_KIND[value.kind]
    if (value.metric && !allowed.includes(value.metric)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['metric'], message: `metric ${value.metric} 不适用于 ${value.kind}` })
    }
  })