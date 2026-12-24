// 启动动画配置：文字存本机 localStorage，图片存 IndexedDB（避免大图撑爆 localStorage）。
// 背景图按 3:2、头像按 1:1 居中裁切后压缩成 JPEG data URL，再写进 IndexedDB。

import defaultArtwork from '../../assets/boot/char-gpt.webp'

export const BOOT_CONFIG_KEY = 'lctera_boot_cfg_v1'
export const BOOT_TITLE_MAX = 16
export const BOOT_CAPTION_MAX = 48
export const BOOT_SUBTITLE_MAX = 60

export type BootImageKind = 'background' | 'avatar'

export interface BootTextConfig {
  title: string
  caption: string
  subtitle: string
}

export interface BootConfig extends BootTextConfig {
  background?: string
  avatar?: string
}

export const DEFAULT_BOOT_TEXT: BootTextConfig = {
  title: 'LCTERA',
  caption: 'COOLING TECHNOLOGY PLATFORM',
  subtitle: '冷却塔智能选型与采购方案'
}

export function defaultBootImage(): string {
  return defaultArtwork
}

/* ---------------- 文字配置：localStorage ---------------- */

function clipText(value: unknown, fallback: string, max: number): string {
  if (typeof value !== 'string') return fallback
  return Array.from(value).slice(0, max).join('')
}

export function parseBootText(raw: string | null): BootTextConfig {
  if (!raw) return { ...DEFAULT_BOOT_TEXT }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_BOOT_TEXT }
    return {
      title: clipText(parsed.title, DEFAULT_BOOT_TEXT.title, BOOT_TITLE_MAX),
      caption: clipText(parsed.caption, DEFAULT_BOOT_TEXT.caption, BOOT_CAPTION_MAX),
      subtitle: clipText(parsed.subtitle, DEFAULT_BOOT_TEXT.subtitle, BOOT_SUBTITLE_MAX)
    }
  } catch {
    return { ...DEFAULT_BOOT_TEXT }
  }
}

export function loadBootText(): BootTextConfig {
  try {
    return parseBootText(window.localStorage.getItem(BOOT_CONFIG_KEY))
  } catch {
    return { ...DEFAULT_BOOT_TEXT }
  }
}

function saveBootText(config: BootTextConfig): boolean {
  const clean: BootTextConfig = {
    title: clipText(config.title, DEFAULT_BOOT_TEXT.title, BOOT_TITLE_MAX),
    caption: clipText(config.caption, DEFAULT_BOOT_TEXT.caption, BOOT_CAPTION_MAX),
    subtitle: clipText(config.subtitle, DEFAULT_BOOT_TEXT.subtitle, BOOT_SUBTITLE_MAX)
  }
  try {
    window.localStorage.setItem(BOOT_CONFIG_KEY, JSON.stringify(clean))
    return true
  } catch {
    return false
  }
}

/* ---------------- 图片配置：IndexedDB ---------------- */

const IMAGE_DB = 'lctera_boot_assets'
const IMAGE_STORE = 'images'

function openImageDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'))
      return
    }
    const request = indexedDB.open(IMAGE_DB, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 打开失败'))
    request.onblocked = () => reject(new Error('IndexedDB 被占用'))
  })
}

function validImage(value: unknown): string | undefined {
  return typeof value === 'string' && /^data:image\//.test(value) ? value : undefined
}

async function readBootImage(kind: BootImageKind): Promise<string | undefined> {
  try {
    const db = await openImageDb()
    try {
      return await new Promise<string | undefined>((resolve) => {
        const tx = db.transaction(IMAGE_STORE, 'readonly')
        const request = tx.objectStore(IMAGE_STORE).get(kind)
        request.onsuccess = () => resolve(validImage(request.result))
        request.onerror = () => resolve(undefined)
        tx.onabort = () => resolve(undefined)
      })
    } finally {
      db.close()
    }
  } catch {
    return undefined
  }
}

async function writeBootImage(kind: BootImageKind, value: string | null): Promise<void> {
  const db = await openImageDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, 'readwrite')
      const store = tx.objectStore(IMAGE_STORE)
      if (value) store.put(value, kind)
      else store.delete(kind)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('图片写入失败'))
      tx.onabort = () => reject(tx.error ?? new Error('图片写入中止'))
    })
  } finally {
    db.close()
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      resolve(fallback)
    }, ms)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve(value)
      },
      () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

/**
 * 读取完整配置：文字同步读，图片异步读；最多等 waitMs，失败或超时回退默认图，不阻塞启动。
 * 任何异常都只降级成默认配置，不抛出。
 */
export async function loadBootConfig(waitMs = 600): Promise<BootConfig> {
  const text = loadBootText()
  const [background, avatar] = await withTimeout(
    Promise.all([readBootImage('background'), readBootImage('avatar')]),
    waitMs,
    [undefined, undefined] as [string | undefined, string | undefined]
  )
  const config: BootConfig = { ...text }
  if (background) config.background = background
  if (avatar) config.avatar = avatar
  return config
}

export async function saveBootConfig(
  config: BootConfig
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!saveBootText(config)) {
    return { ok: false, error: '本机存储空间不足，文字配置没能保存。' }
  }
  try {
    await writeBootImage('background', validImage(config.background) ?? null)
    await writeBootImage('avatar', validImage(config.avatar) ?? null)
    return { ok: true }
  } catch {
    return { ok: false, error: '图片没能保存到本机图片库，可以换一张更小的图再试。' }
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片读不出来，换一张试试。'))
    img.src = src
  })
}

export async function processBootImage(file: File, kind: BootImageKind): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择 PNG、JPEG 或 WebP 图片。')
  if (file.size > 20 * 1024 * 1024) throw new Error('图片超过 20MB，压缩一下再试。')
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const width = kind === 'background' ? 1536 : 512
    const height = kind === 'background' ? 1024 : 512
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('画布初始化失败。')
    ctx.fillStyle = '#070b09'
    ctx.fillRect(0, 0, width, height)
    const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight)
    const dw = img.naturalWidth * scale
    const dh = img.naturalHeight * scale
    ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh)
    return canvas.toDataURL('image/jpeg', kind === 'background' ? 0.84 : 0.88)
  } finally {
    URL.revokeObjectURL(url)
  }
}