import { getSetting, setSetting } from '@features/settings/main/settingsRepo'
import type { DashboardPrefs } from '@features/business/types'

/** 首页工作台的岗位预设与隐藏块，存进 settings 表，换机器、重装都不丢 */
const PREFS_KEY = 'dashboard.prefs'

export const DASHBOARD_PRESETS = [
  'all',
  'owner',
  'project',
  'tech',
  'purchase',
  'warehouse',
  'production',
  'quality',
  'aftersales'
] as const

function sanitize(input: unknown): DashboardPrefs {
  const raw = (input ?? {}) as Partial<DashboardPrefs>
  const preset =
    typeof raw.preset === 'string' && (DASHBOARD_PRESETS as readonly string[]).includes(raw.preset)
      ? raw.preset
      : 'all'
  const hidden: Record<string, boolean> = {}
  if (raw.hidden && typeof raw.hidden === 'object') {
    for (const [key, value] of Object.entries(raw.hidden)) {
      if (typeof value === 'boolean' && value) hidden[key] = true
    }
  }
  return { preset, hidden }
}

export function getDashboardPrefs(): DashboardPrefs {
  const raw = getSetting(PREFS_KEY)
  if (!raw) return { preset: 'all', hidden: {} }
  try {
    return sanitize(JSON.parse(raw))
  } catch {
    return { preset: 'all', hidden: {} }
  }
}

export function saveDashboardPrefs(input: { preset?: string; hidden?: Record<string, boolean> }): DashboardPrefs {
  const next = sanitize({ ...getDashboardPrefs(), ...input })
  setSetting(PREFS_KEY, JSON.stringify(next))
  return next
}