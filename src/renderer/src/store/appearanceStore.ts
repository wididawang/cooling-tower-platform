import { create } from 'zustand'

/**
 * LCTERA V4.0 · Liquid Glass 外观状态（主题皮肤 + 桌面背景）
 * 只存在渲染层的 localStorage（键 kelde:appearance/v2），不改数据库、不走 IPC。
 * 每次修改即时应用到 <html data-skin> 与 CSS 变量上（实时预览），并立即写入 localStorage（重启保留）。
 */

export type SkinId = 'crystal' | 'midnight' | 'titanium' | 'ocean' | 'aurora' | 'custom'
export type BgKind = 'quantum' | 'skin' | 'preset' | 'image' | 'solid'
export type BgFit = 'cover' | 'contain' | 'center' | 'custom'
export type BgAnimation = 'high' | 'balanced' | 'eco' | 'off'

export interface AppearanceData {
  skin: SkinId
  bgKind: BgKind
  /** 动态科技背景性能模式：高性能 / 平衡 / 节能 / 关闭 */
  bgAnimation: BgAnimation
  presetId: string
  bgImage: string | null
  bgImageName: string | null
  solidColor: string
  fit: BgFit
  posX: number
  posY: number
  /** 背景层模糊（px） */
  bgBlur: number
  /** 背景层亮度（%） */
  bgBrightness: number
  /** 玻璃模块不透明度（%） */
  glassOpacity: number
  /** 自定义主题：主色与深浅 */
  customAccent: string
  customDark: boolean
}

export interface SkinMeta {
  id: SkinId
  name: string
  en: string
  dark: boolean
  swatch: [string, string, string]
}

export const SKINS: SkinMeta[] = [
  { id: 'crystal', name: '晶透白', en: 'Crystal White', dark: false, swatch: ['#eef3fb', '#ffffff', '#2563eb'] },
  { id: 'midnight', name: '午夜黑', en: 'Midnight Black', dark: true, swatch: ['#0b0e15', '#1a2030', '#7aa2ff'] },
  { id: 'titanium', name: '钛金灰', en: 'Titanium Gray', dark: false, swatch: ['#dce0e7', '#f3f5f8', '#3b6fd8'] },
  { id: 'ocean', name: '深海蓝', en: 'Ocean Blue', dark: true, swatch: ['#071a33', '#123260', '#58a6ff'] },
  { id: 'aurora', name: '极光', en: 'Aurora', dark: true, swatch: ['#0b1a24', '#143a40', '#5fdcc0'] },
  { id: 'custom', name: '自定义', en: 'Custom', dark: false, swatch: ['#eef1f6', '#ffffff', '#7c5cff'] }
]

export interface BackgroundPreset {
  id: string
  name: string
  dark: boolean
  css: string
}

/** 内置高级背景主题（CSS 渐变合成，不占内存、随窗口自适应） */
export const BG_PRESETS: BackgroundPreset[] = [
  {
    id: 'mist',
    name: '晨雾',
    dark: false,
    css: 'radial-gradient(1100px 800px at 12% 8%, #e3edff 0%, transparent 60%), radial-gradient(1000px 760px at 88% 92%, #e2f5ef 0%, transparent 56%), linear-gradient(160deg, #f5f8fc 0%, #e7edf6 100%)'
  },
  {
    id: 'pearl',
    name: '珠光',
    dark: false,
    css: 'radial-gradient(900px 700px at 22% 18%, #ffffff 0%, transparent 62%), radial-gradient(1100px 800px at 82% 84%, #e8ecf4 0%, transparent 58%), linear-gradient(150deg, #f1f4f9 0%, #dfe5ee 100%)'
  },
  {
    id: 'dawn',
    name: '晨曦',
    dark: false,
    css: 'radial-gradient(1000px 760px at 10% 10%, #ffe6d2 0%, transparent 58%), radial-gradient(960px 760px at 92% 86%, #d9e7ff 0%, transparent 56%), linear-gradient(160deg, #fdf7f1 0%, #e7edf9 100%)'
  },
  {
    id: 'seabreeze',
    name: '海风',
    dark: false,
    css: 'radial-gradient(1000px 720px at 86% 6%, #d8f1fb 0%, transparent 58%), radial-gradient(960px 720px at 8% 94%, #e2e9ff 0%, transparent 56%), linear-gradient(165deg, #f2f9fd 0%, #e3edf7 100%)'
  },
  {
    id: 'lavender',
    name: '暮紫',
    dark: false,
    css: 'radial-gradient(1000px 740px at 14% 8%, #ece2ff 0%, transparent 58%), radial-gradient(900px 720px at 90% 90%, #dce9ff 0%, transparent 56%), linear-gradient(160deg, #f7f4fd 0%, #e7e9f7 100%)'
  },
  {
    id: 'graphite',
    name: '石墨',
    dark: true,
    css: 'radial-gradient(1000px 760px at 16% 10%, #2a3140 0%, transparent 60%), radial-gradient(900px 700px at 86% 90%, #232a38 0%, transparent 56%), linear-gradient(160deg, #12161f 0%, #0b0e15 100%)'
  },
  {
    id: 'nebula',
    name: '星云',
    dark: true,
    css: 'radial-gradient(1000px 760px at 14% 12%, #3a2a72 0%, transparent 58%), radial-gradient(900px 700px at 88% 84%, #164a6e 0%, transparent 56%), linear-gradient(160deg, #0d1226 0%, #080b18 100%)'
  },
  {
    id: 'forest',
    name: '深林',
    dark: true,
    css: 'radial-gradient(1000px 760px at 12% 12%, #14473c 0%, transparent 58%), radial-gradient(900px 700px at 88% 88%, #1d3247 0%, transparent 56%), linear-gradient(160deg, #0b1a1a 0%, #091318 100%)'
  }
]

export const SOLID_PRESETS = ['#eef2f8', '#f5f1ea', '#e7f2ee', '#e9ecf6', '#101725', '#1c2740', '#2c2340', '#12303a']

export const DEFAULT_APPEARANCE: AppearanceData = {
  skin: 'midnight',
  bgKind: 'quantum',
  bgAnimation: 'high',
  presetId: 'mist',
  bgImage: null,
  bgImageName: null,
  solidColor: '#eef2f8',
  fit: 'cover',
  posX: 50,
  posY: 50,
  bgBlur: 0,
  bgBrightness: 100,
  glassOpacity: 62,
  customAccent: '#7c5cff',
  customDark: false
}

const STORAGE_KEY = 'kelde:appearance/v2'

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

const SKIN_IDS: SkinId[] = SKINS.map((s) => s.id)
const BG_KINDS: BgKind[] = ['quantum', 'skin', 'preset', 'image', 'solid']
const BG_FITS: BgFit[] = ['cover', 'contain', 'center', 'custom']
const BG_ANIMATIONS: BgAnimation[] = ['high', 'balanced', 'eco', 'off']

export function normalizeAppearance(raw: Partial<AppearanceData> | null | undefined): AppearanceData {
  const src = raw ?? {}
  return {
    skin: SKIN_IDS.includes(src.skin as SkinId) ? (src.skin as SkinId) : DEFAULT_APPEARANCE.skin,
    bgKind: BG_KINDS.includes(src.bgKind as BgKind) ? (src.bgKind as BgKind) : DEFAULT_APPEARANCE.bgKind,
    bgAnimation: BG_ANIMATIONS.includes(src.bgAnimation as BgAnimation)
      ? (src.bgAnimation as BgAnimation)
      : DEFAULT_APPEARANCE.bgAnimation,
    presetId: BG_PRESETS.some((p) => p.id === src.presetId) ? (src.presetId as string) : DEFAULT_APPEARANCE.presetId,
    bgImage: typeof src.bgImage === 'string' && src.bgImage.startsWith('data:image/') ? src.bgImage : null,
    bgImageName: typeof src.bgImageName === 'string' ? src.bgImageName : null,
    solidColor: typeof src.solidColor === 'string' ? src.solidColor : DEFAULT_APPEARANCE.solidColor,
    fit: BG_FITS.includes(src.fit as BgFit) ? (src.fit as BgFit) : DEFAULT_APPEARANCE.fit,
    posX: clamp(Number(src.posX ?? 50), 0, 100),
    posY: clamp(Number(src.posY ?? 50), 0, 100),
    bgBlur: clamp(Number(src.bgBlur ?? 0), 0, 60),
    bgBrightness: clamp(Number(src.bgBrightness ?? 100), 40, 160),
    glassOpacity: clamp(Number(src.glassOpacity ?? 62), 25, 95),
    customAccent: typeof src.customAccent === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.customAccent) ? src.customAccent : DEFAULT_APPEARANCE.customAccent,
    customDark: Boolean(src.customDark)
  }
}

function pickData(state: AppearanceData): AppearanceData {
  return {
    skin: state.skin,
    bgKind: state.bgKind,
    bgAnimation: state.bgAnimation,
    presetId: state.presetId,
    bgImage: state.bgImage,
    bgImageName: state.bgImageName,
    solidColor: state.solidColor,
    fit: state.fit,
    posX: state.posX,
    posY: state.posY,
    bgBlur: state.bgBlur,
    bgBrightness: state.bgBrightness,
    glassOpacity: state.glassOpacity,
    customAccent: state.customAccent,
    customDark: state.customDark
  }
}

export function loadAppearance(): AppearanceData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_APPEARANCE }
    const parsed = JSON.parse(raw) as Partial<AppearanceData>
    // 旧版（V4.0 Liquid Glass 早期）没存 bgAnimation：升级到动态科技背景时默认切到深空动态背景，
    // 但保留用户之前上传的背景图，切到「上传图片」时不用重新上传
    if (typeof parsed.bgAnimation !== 'string') {
      return normalizeAppearance({
        ...DEFAULT_APPEARANCE,
        bgImage: parsed.bgImage ?? null,
        bgImageName: parsed.bgImageName ?? null,
        bgKind: 'quantum',
        bgAnimation: 'high'
      })
    }
    return normalizeAppearance(parsed)
  } catch {
    return { ...DEFAULT_APPEARANCE }
  }
}

export function saveAppearance(data: AppearanceData): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pickData(data)))
    return true
  } catch {
    return false
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return [37, 99, 235]
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)]
}

function triplet(rgb: [number, number, number]): string {
  return `${rgb[0]} ${rgb[1]} ${rgb[2]}`
}

/** 把外观设置写到 <html> 的 data-skin / CSS 变量上（皮肤令牌在 liquid-glass.css 里） */
export function applyAppearanceToDom(data: AppearanceData): void {
  const root = document.documentElement
  root.dataset.skin = data.skin
  root.dataset.customDark = data.customDark ? 'true' : 'false'
  root.dataset.bgKind = data.bgKind
  root.dataset.bgAnimation = data.bgAnimation
  const darkSkin = data.skin === 'midnight' || data.skin === 'ocean' || data.skin === 'aurora' || (data.skin === 'custom' && data.customDark)
  root.dataset.skinTone = darkSkin ? 'dark' : 'light'
  // 动态科技背景固定为深空底色：首帧渲染前就标记为深色背景，避免浅色皮肤出现白字/黑字闪烁
  if (data.bgKind === 'quantum') root.dataset.bgLum = 'dark'
  else if (data.bgKind === 'skin') root.dataset.bgLum = darkSkin ? 'dark' : 'light'
  else if (data.bgKind === 'preset') root.dataset.bgLum = isPresetDark(data.presetId) ? 'dark' : 'light'
  else if (data.bgKind === 'solid') root.dataset.bgLum = isSolidDark(data.solidColor) ? 'dark' : 'light'
  root.style.setProperty('--glass-alpha', (clamp(data.glassOpacity, 25, 95) / 100).toFixed(2))
  root.style.setProperty('--backdrop-blur', `${clamp(data.bgBlur, 0, 60)}px`)
  root.style.setProperty('--backdrop-brightness', `${clamp(data.bgBrightness, 40, 160)}%`)

  if (data.skin === 'custom') {
    const base = hexToRgb(data.customAccent)
    const accent = triplet(base)
    const hover = triplet(mixRgb(base, [0, 0, 0], 0.16))
    const active = triplet(mixRgb(base, [0, 0, 0], 0.28))
    const soft = data.customDark ? triplet(mixRgb(base, [16, 22, 36], 0.78)) : triplet(mixRgb(base, [255, 255, 255], 0.88))
    root.style.setProperty('--accent-rgb', accent)
    root.style.setProperty('--accent-2-rgb', accent)
    root.style.setProperty('--accent-hover-rgb', hover)
    root.style.setProperty('--accent-active-rgb', active)
    root.style.setProperty('--accent-soft-rgb', soft)
    root.style.setProperty('--focus-ring-rgb', accent)
  } else {
    for (const name of [
      '--accent-rgb',
      '--accent-2-rgb',
      '--accent-hover-rgb',
      '--accent-active-rgb',
      '--accent-soft-rgb',
      '--focus-ring-rgb'
    ]) {
      root.style.removeProperty(name)
    }
  }
}

/** 背景层（AppBackdrop）与设置页预览共用的背景样式 */
export type BackdropSource = Pick<AppearanceData, 'bgKind' | 'presetId' | 'bgImage' | 'solidColor' | 'fit' | 'posX' | 'posY'>

export function computeBackdropStyle(data: BackdropSource): {
  background: string
  backgroundSize: string
  backgroundPosition: string
  backgroundColor: string
} {
  if (data.bgKind === 'quantum') {
    return {
      background:
        'radial-gradient(1100px 760px at 12% 8%, rgb(22 119 255 / 0.22) 0%, transparent 60%), radial-gradient(900px 680px at 88% 18%, rgb(0 217 255 / 0.12) 0%, transparent 58%), radial-gradient(1000px 820px at 52% 108%, rgb(128 91 255 / 0.22) 0%, transparent 62%), linear-gradient(155deg, #07111f 0%, #0a1628 46%, #101a35 100%)',
      backgroundSize: 'auto',
      backgroundPosition: 'center',
      backgroundColor: '#07111f'
    }
  }
  if (data.bgKind === 'image' && data.bgImage) {
    const size = data.fit === 'cover' ? 'cover' : data.fit === 'contain' ? 'contain' : 'auto'
    const position = data.fit === 'custom' ? `${data.posX}% ${data.posY}%` : data.fit === 'center' ? 'center center' : 'center center'
    return {
      background: `url("${data.bgImage}")`,
      backgroundSize: size,
      backgroundPosition: position,
      backgroundColor: '#0d121c'
    }
  }
  if (data.bgKind === 'solid') {
    return { background: data.solidColor, backgroundSize: 'auto', backgroundPosition: 'center', backgroundColor: data.solidColor }
  }
  if (data.bgKind === 'preset') {
    const preset = BG_PRESETS.find((p) => p.id === data.presetId) ?? BG_PRESETS[0]
    return { background: preset.css, backgroundSize: 'auto', backgroundPosition: 'center', backgroundColor: preset.dark ? '#0c1018' : '#eef2f8' }
  }
  // 主题默认背景：用 CSS 变量 --lg-skin-bg（按 data-skin 定义）
  return { background: 'var(--lg-skin-bg)', backgroundSize: 'auto', backgroundPosition: 'center', backgroundColor: 'transparent' }
}

/** 背景明暗（用于玻璃自动适配文字与材质对比度）：返回 'dark' 表示这块背景偏暗 */
export function isPresetDark(presetId: string): boolean {
  return BG_PRESETS.find((p) => p.id === presetId)?.dark ?? false
}

export function isSolidDark(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex)
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.46
}

interface AppearanceStore extends AppearanceData {
  patch: (patch: Partial<AppearanceData>) => void
  selectSkin: (skin: SkinId) => void
  resetBackground: () => void
  resetAll: () => void
  save: () => boolean
}

let persistTimer: number | null = null

/** 滑块拖动时合并写入，避免每帧都序列化背景图 */
function schedulePersist(data: AppearanceData): void {
  if (persistTimer !== null) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = null
    saveAppearance(data)
  }, 160)
}

function commit(set: (partial: Partial<AppearanceStore>) => void, get: () => AppearanceStore, next: Partial<AppearanceData>): void {
  set(next)
  const data = pickData(get())
  applyAppearanceToDom(data)
  schedulePersist(data)
}

export const useAppearance = create<AppearanceStore>()((set, get) => ({
  ...loadAppearance(),
  patch: (patch) => commit(set, get, normalizeAppearance({ ...pickData(get()), ...patch })),
  selectSkin: (skin) => commit(set, get, { skin }),
  resetBackground: () =>
    commit(set, get, {
      bgKind: DEFAULT_APPEARANCE.bgKind,
      bgAnimation: DEFAULT_APPEARANCE.bgAnimation,
      presetId: DEFAULT_APPEARANCE.presetId,
      bgImage: null,
      bgImageName: null,
      solidColor: DEFAULT_APPEARANCE.solidColor,
      fit: DEFAULT_APPEARANCE.fit,
      posX: DEFAULT_APPEARANCE.posX,
      posY: DEFAULT_APPEARANCE.posY,
      bgBlur: DEFAULT_APPEARANCE.bgBlur,
      bgBrightness: DEFAULT_APPEARANCE.bgBrightness,
      glassOpacity: DEFAULT_APPEARANCE.glassOpacity
    }),
  resetAll: () => commit(set, get, { ...DEFAULT_APPEARANCE }),
  save: () => {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer)
      persistTimer = null
    }
    return saveAppearance(pickData(get()))
  }
}))

/** 启动时（main.tsx 渲染前）调一次：把上次保存的主题 / 背景写到 DOM */
export function initLiquidAppearance(): void {
  applyAppearanceToDom(pickData(useAppearance.getState()))
}