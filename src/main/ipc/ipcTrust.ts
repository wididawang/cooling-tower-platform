import { FATAL_BLOCK_MESSAGE, isFatalMode } from '@main/utils/fatalState'

/**
 * IPC 可信调用者校验（TASK-10）。
 * 只接受当前主窗口的 mainFrame 发来的调用：
 * - webContents id 必须是已登记的主窗口；
 * - 必须是 mainFrame，子 frame / iframe 一律拒绝；
 * - URL 必须在精确 allowlist 内：开发模式为 dev server 地址，打包模式为 renderer index.html 的 file URL。
 */

export interface IpcSenderSnapshot {
  senderId: number
  senderDestroyed: boolean
  isMainFrame: boolean
  frameUrl: string
}

export interface TrustedRendererConfig {
  webContentsId: number
  /** 开发模式允许的 Vite dev server 地址；打包模式为 null */
  devServerUrl: string | null
  /** 打包模式允许的 renderer/index.html file URL */
  rendererFileUrl: string
}

let trustedRenderer: TrustedRendererConfig | null = null

export function setTrustedRenderer(config: TrustedRendererConfig): void {
  trustedRenderer = { ...config }
}

export function clearTrustedRenderer(webContentsId?: number): void {
  if (webContentsId === undefined || trustedRenderer?.webContentsId === webContentsId) {
    trustedRenderer = null
  }
}

export function getTrustedRenderer(): TrustedRendererConfig | null {
  return trustedRenderer
}

export function resetTrustedRendererForTest(): void {
  trustedRenderer = null
}

function normalizePathname(pathname: string): string {
  if (!pathname) return '/'
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

function parseUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

/** 判断一个 frame URL 是否在可信 allowlist 中（精确匹配，不接受任意同源路径） */
export function isTrustedFrameUrl(frameUrl: string, config: TrustedRendererConfig): boolean {
  if (typeof frameUrl !== 'string' || frameUrl.trim().length === 0) return false
  const candidate = parseUrl(frameUrl.trim())
  if (!candidate) return false

  if (config.devServerUrl) {
    const dev = parseUrl(config.devServerUrl)
    if (!dev) return false
    if (candidate.protocol !== dev.protocol) return false
    if (candidate.host.toLowerCase() !== dev.host.toLowerCase()) return false
    if (candidate.search !== dev.search) return false
    if (normalizePathname(candidate.pathname) !== normalizePathname(dev.pathname)) return false
    return true
  }

  const allowed = parseUrl(config.rendererFileUrl)
  if (!allowed || allowed.protocol !== 'file:' || candidate.protocol !== 'file:') return false
  // 打包后的本地页面只接受精确文件地址，不允许 query 参数；hash 是前端路由（如 #/tasks），不影响实际加载的页面，允许携带
  if (candidate.search) return false
  let candidatePath = ''
  let allowedPath = ''
  try {
    candidatePath = decodeURIComponent(candidate.pathname)
    allowedPath = decodeURIComponent(allowed.pathname)
  } catch {
    return false
  }
  if (process.platform === 'win32') {
    candidatePath = candidatePath.replace(/\//g, '\\').toLowerCase()
    allowedPath = allowedPath.replace(/\//g, '\\').toLowerCase()
  }
  return candidatePath === allowedPath
}

export interface IpcSenderCheck {
  ok: boolean
  reason?: string
}

export function verifyTrustedSender(
  sender: IpcSenderSnapshot | null | undefined,
  config: TrustedRendererConfig | null = trustedRenderer
): IpcSenderCheck {
  if (!config) return { ok: false, reason: '主窗口尚未登记，拒绝 IPC 调用' }
  if (!sender) return { ok: false, reason: '缺少调用者信息' }
  if (sender.senderDestroyed) return { ok: false, reason: '调用窗口已销毁' }
  if (!sender.isMainFrame) return { ok: false, reason: '拒绝来自子 frame 的 IPC 调用' }
  if (sender.senderId !== config.webContentsId) return { ok: false, reason: '调用者不是当前主窗口' }
  if (!isTrustedFrameUrl(sender.frameUrl, config)) return { ok: false, reason: '调用页面地址不在可信列表中' }
  return { ok: true }
}

/**
 * 统一入口检查：来源不可信或主进程已进入 fatal 状态时返回给界面的错误文案，通过则返回 null。
 * 放在 handle() 最前面，渲染层无法绕过。
 */
export function evaluateIpcCall(
  sender: IpcSenderSnapshot | null | undefined,
  config: TrustedRendererConfig | null = trustedRenderer
): string | null {
  const check = verifyTrustedSender(sender, config)
  if (!check.ok) return '不允许的调用来源'
  if (isFatalMode()) return FATAL_BLOCK_MESSAGE
  return null
}

export function snapshotFromEvent(event: {
  sender: { id: number; isDestroyed: () => boolean; mainFrame: unknown }
  senderFrame: { url?: string } | null
}): IpcSenderSnapshot {
  let isMainFrame = false
  let frameUrl = ''
  try {
    const sender = event.sender as unknown as { id: number; isDestroyed: () => boolean; mainFrame?: unknown }
    const frame = event.senderFrame
    isMainFrame = Boolean(frame && sender.mainFrame && frame === sender.mainFrame)
    frameUrl = typeof frame?.url === 'string' ? frame.url : ''
    return { senderId: sender.id, senderDestroyed: sender.isDestroyed(), isMainFrame, frameUrl }
  } catch {
    return { senderId: -1, senderDestroyed: true, isMainFrame: false, frameUrl: '' }
  }
}