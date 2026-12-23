export type ThemeMode = 'dark' | 'light' | 'contrast'

export const THEME_STORAGE_KEY = 'kelde:theme'
export const MOTION_STORAGE_KEY = 'kelde:motion-off'

export const THEME_LABELS: Record<ThemeMode, string> = {
  dark: '深色科技主题',
  light: '极简商务主题',
  contrast: '高对比度'
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** V4.0 极简高端商务风起，默认主题为浅色；旧版本存下的 'dark' 升级后按浅色处理，只保留高对比度 */
export function getStoredTheme(): ThemeMode {
  const value = safeGet(THEME_STORAGE_KEY)
  return value === 'contrast' ? 'contrast' : 'light'
}

export function getStoredMotionOff(): boolean {
  return safeGet(MOTION_STORAGE_KEY) === '1'
}

/** 应用主题与动效偏好：写到 <html data-theme data-motion>，CSS 据此切换令牌与关闭动画 */
export function applyAppearance(theme: ThemeMode, motionOff: boolean): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.dataset.motion = motionOff ? 'off' : 'on'
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    window.localStorage.setItem(MOTION_STORAGE_KEY, motionOff ? '1' : '0')
  } catch {
    // 偏好存不下时只影响下次启动，不影响当前会话
  }
  window.dispatchEvent(new CustomEvent('kelde:appearance-changed', { detail: { theme, motionOff } }))
}

export function initAppearance(): void {
  applyAppearance(getStoredTheme(), getStoredMotionOff())
}