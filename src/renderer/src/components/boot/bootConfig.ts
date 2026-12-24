// 启动动画配置：只存本机 localStorage，配置损坏/数值非法时自动回退默认值。

export interface BootConfig {
  /** 是否启用启动动画；关闭后启动直接进入业务界面 */
  enabled: boolean
  /** 主标题（原片 ChatGPT 位置） */
  title: string
  /** 主标题字号缩放：0.7 ~ 1.3 */
  titleScale: number
  /** 是否显示左下角跳过提示 */
  showSkipHint: boolean
  /** 跳过提示文字（原片 ESC 跳过并打开 Codex 位置） */
  skipHint: string
  /** 播放速度：0.5 ~ 1.5 */
  playbackRate: number
  /** 退出淡出时长（毫秒）：0 ~ 1000 */
  exitMs: number
}

export const BOOT_CONFIG_KEY = 'lctera_boot_cfg_v2'
export const BOOT_TITLE_MAX = 20
export const BOOT_SKIP_MAX = 24

export const DEFAULT_BOOT_CONFIG: BootConfig = {
  enabled: true,
  title: 'LCTERA',
  titleScale: 1,
  showSkipHint: true,
  skipHint: 'ESC 跳过',
  playbackRate: 1,
  exitMs: 280
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100))
}

export function normalizeBootConfig(raw: unknown): BootConfig {
  const src = raw && typeof raw === 'object' ? (raw as Partial<BootConfig>) : {}
  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_BOOT_CONFIG.enabled,
    title:
      typeof src.title === 'string'
        ? Array.from(src.title).slice(0, BOOT_TITLE_MAX).join('')
        : DEFAULT_BOOT_CONFIG.title,
    titleScale: clamp(src.titleScale, 0.7, 1.3, DEFAULT_BOOT_CONFIG.titleScale),
    showSkipHint: typeof src.showSkipHint === 'boolean' ? src.showSkipHint : DEFAULT_BOOT_CONFIG.showSkipHint,
    skipHint:
      typeof src.skipHint === 'string'
        ? Array.from(src.skipHint).slice(0, BOOT_SKIP_MAX).join('')
        : DEFAULT_BOOT_CONFIG.skipHint,
    playbackRate: clamp(src.playbackRate, 0.5, 1.5, DEFAULT_BOOT_CONFIG.playbackRate),
    exitMs: clamp(src.exitMs, 0, 1000, DEFAULT_BOOT_CONFIG.exitMs)
  }
}

export function loadBootConfig(): BootConfig {
  try {
    const raw = window.localStorage.getItem(BOOT_CONFIG_KEY)
    if (!raw) return { ...DEFAULT_BOOT_CONFIG }
    return normalizeBootConfig(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_BOOT_CONFIG }
  }
}

export function saveBootConfig(config: BootConfig): { ok: true } | { ok: false; error: string } {
  try {
    window.localStorage.setItem(BOOT_CONFIG_KEY, JSON.stringify(normalizeBootConfig(config)))
    return { ok: true }
  } catch {
    return { ok: false, error: '保存失败：本机存储不可用' }
  }
}