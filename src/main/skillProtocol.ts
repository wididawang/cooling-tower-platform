import { existsSync, promises as fs } from 'fs'
import path from 'path'
import { app, protocol } from 'electron'
import { logger } from '@main/utils/logger'

/**
 * cooling-tower-library Skill 页面的只读协议：
 * lctera-skill://tower-library/<相对 cooling-tower-library 根目录的路径>
 *
 * 安全边界：
 * - 只映射 cooling-tower-library 一个目录（templates/ 下是页面、脚本、CAD 图纸，templates/data/ 下是内嵌数据），
 *   URL 只取相对路径，逐段校验后拼到目录里；
 * - 拒绝 ../、编码穿越、反斜杠、盘符冒号、空字节等写法，realpath 之后再确认没有经符号链接逃出目录；
 * - 只读文件，不提供写入/删除/移动；
 * - 页面自身的 CSP 由协议响应头按最小权限下发，不关闭主程序 CSP，也不开放 Node 能力。
 */

export const SKILL_SCHEME = 'lctera-skill'
export const SKILL_HOST = 'tower-library'
/** 兼容回退目录：独立副本里的 cooling-tower-library Skill 目录（主仓库内找不到时才用） */
export const DEFAULT_TOWER_LIBRARY_DIR =
  'G:\\LC\\AI产出\\冷却塔技术平台\\cooling-platform-技能页改造\\skills\\cooling-tower-library'
/** 主仓库内 Skill 相对路径（仓库根 / app 路径下） */
export const TOWER_LIBRARY_RELATIVE_DIR = 'skills/cooling-tower-library'
export const TOWER_LIBRARY_ENTRY = `${SKILL_SCHEME}://${SKILL_HOST}/templates/tower-library.html`

/** 页面必须存在的文件（缺任意一个都算 Skill 目录不完整，页面给出明确提示） */
export const TOWER_LIBRARY_REQUIRED_FILES = [
  'templates/tower-library.html',
  'templates/excel-import.js',
  'templates/vendor/xlsx.full.min.js',
  'templates/data/towers-data.js',
  'templates/data/cad-drawings.js'
] as const

/** 主仓库相对路径候选（按优先级）：app 路径（开发=仓库根、打包=asar 根）→ 工作目录 → 构建产物相对 → resources */
export function towerLibraryDirCandidates(input: {
  appPath?: string | null
  cwd?: string | null
  dirname?: string | null
  resourcesPath?: string | null
}): string[] {
  const rel = TOWER_LIBRARY_RELATIVE_DIR.split('/')
  const candidates: string[] = []
  const push = (base: string | null | undefined, ...segments: string[]): void => {
    if (!base || !base.trim()) return
    const candidate = path.resolve(base, ...segments)
    if (!candidates.includes(candidate)) candidates.push(candidate)
  }
  // 打包后 app 路径在 app.asar 内：CAD 图纸要交给系统程序打开，必须优先用 asarUnpack 的真实文件
  if (input.appPath && /app\.asar$/i.test(input.appPath.trim())) {
    push(path.dirname(input.appPath.trim()), 'app.asar.unpacked', ...rel)
  }
  push(input.appPath, ...rel)
  push(input.cwd, ...rel)
  // 构建产物 out/main → 仓库根；源码 src/main → 仓库根
  push(input.dirname, '..', '..', ...rel)
  push(input.dirname, '..', '..', '..', ...rel)
  push(input.resourcesPath, ...rel)
  return candidates
}

/**
 * 选 Skill 目录：环境变量显式配置最优先；其次主仓库相对路径中第一个含入口页面的；
 * 都没有才回退独立副本硬编码目录（兼容旧部署）。exists 可注入便于测试。
 */
export function pickTowerLibraryDir(input: {
  configured?: string | null
  candidates: readonly string[]
  fallback?: string
  exists?: (candidate: string) => boolean
}): string {
  const configured = input.configured?.trim()
  if (configured) return path.resolve(configured)
  const exists =
    input.exists ??
    ((candidate: string): boolean => existsSync(path.join(candidate, 'templates', 'tower-library.html')))
  for (const candidate of input.candidates) {
    if (exists(candidate)) return path.resolve(candidate)
  }
  return path.resolve(input.fallback ?? DEFAULT_TOWER_LIBRARY_DIR)
}

/** Skill 目录：环境变量 > 主仓库 skills/cooling-tower-library > 独立副本回退 */
export function getTowerLibraryDir(): string {
  let appPath: string | null = null
  try {
    appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : null
  } catch {
    appPath = null
  }
  return pickTowerLibraryDir({
    configured: process.env.LCTERA_TOWER_LIBRARY_DIR,
    candidates: towerLibraryDirCandidates({
      appPath,
      cwd: process.cwd(),
      dirname: typeof __dirname === 'string' ? __dirname : null,
      resourcesPath: (process as { resourcesPath?: string }).resourcesPath ?? null
    })
  })
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.dwg': 'application/acad'
}

/**
 * Skill 页面的最小权限 CSP：页面自带内联样式/脚本，脚本只来自自身和同源文件，
 * 不联网、不嵌子框架、不加载对象、不允许改 base 或表单外发。
 */
export const SKILL_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

export interface SkillAssetResolution {
  ok: boolean
  status: number
  message: string
  /** 相对 templates 根目录、用 / 分隔的路径（ok=true 才有） */
  relativePath?: string
  mime?: string
}

const WINDOWS_FORBIDDEN_CHARS = '<>:"|?*'

/** Windows 文件名非法字符（含控制字符）直接用字符码判断，避免控制字符正则 */
function hasForbiddenFilenameChars(segment: string): boolean {
  for (let index = 0; index < segment.length; index += 1) {
    if (segment.charCodeAt(index) < 0x20) return true
    if (WINDOWS_FORBIDDEN_CHARS.includes(segment[index] ?? '')) return true
  }
  return false
}

/**
 * 从原始 URL 字符串里取路径分段（逐段 decodeURIComponent）。
 * 故意不用 new URL().pathname：它会把 ../、%2e%2e 之类的穿越写法悄悄规范化掉，看不出原始意图。
 */
function extractRawPathSegments(rawUrl: string): string[] | null {
  const prefix = `${SKILL_SCHEME}://`
  if (rawUrl.slice(0, prefix.length).toLowerCase() !== prefix) return null
  let rest = rawUrl.slice(prefix.length)
  const hashIndex = rest.indexOf('#')
  if (hashIndex >= 0) rest = rest.slice(0, hashIndex)
  const queryIndex = rest.indexOf('?')
  if (queryIndex >= 0) rest = rest.slice(0, queryIndex)
  const slashIndex = rest.indexOf('/')
  if (slashIndex < 0) return []
  const pathPart = rest.slice(slashIndex + 1)
  if (pathPart.length === 0) return []
  const segments: string[] = []
  for (const rawSegment of pathPart.split('/')) {
    if (rawSegment.length === 0) continue
    let decoded: string
    try {
      decoded = decodeURIComponent(rawSegment)
    } catch {
      return null
    }
    segments.push(decoded)
  }
  return segments
}

/** 解析并校验 lctera-skill 请求地址；纯函数，不碰文件系统 */
export function resolveSkillAssetRequest(rawUrl: string): SkillAssetResolution {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { ok: false, status: 400, message: '地址格式不合法' }
  }
  if (url.protocol !== `${SKILL_SCHEME}:`) {
    return { ok: false, status: 403, message: '不允许访问的协议' }
  }
  if (url.username || url.password || url.port) {
    return { ok: false, status: 400, message: '地址格式不合法' }
  }
  if (url.hostname.toLowerCase() !== SKILL_HOST) {
    return { ok: false, status: 404, message: '未找到资源' }
  }
  const segments = extractRawPathSegments(rawUrl)
  if (segments === null) {
    return { ok: false, status: 400, message: '地址编码不合法' }
  }
  if (segments.length === 0) {
    return { ok: false, status: 404, message: '未找到资源' }
  }
  for (const segment of segments) {
    if (
      segment === '.' ||
      segment === '..' ||
      segment.includes('/') ||
      segment.includes('\\') ||
      segment.includes('\0') ||
      segment.includes(':') ||
      hasForbiddenFilenameChars(segment) ||
      segment.endsWith('.') ||
      segment.endsWith(' ')
    ) {
      return { ok: false, status: 400, message: '资源路径不合法' }
    }
  }
  const relativePath = segments.join('/')
  const extension = path.posix.extname(relativePath).toLowerCase()
  const mime = MIME_BY_EXT[extension]
  if (!mime) {
    return { ok: false, status: 403, message: '不允许读取的文件类型' }
  }
  return { ok: true, status: 200, message: '', relativePath, mime }
}

export type SkillFileLookup =
  | { ok: true; filePath: string }
  | { ok: false; status: number; message: string }

/**
 * 把「已通过 resolveSkillAssetRequest 校验的相对路径」落成 templates 目录里的真实文件路径：
 * realpath 解析符号链接后再确认仍在 templates 根目录内，且必须是普通文件。
 */
export async function resolveExistingSkillFile(templatesDir: string, relativePath: string): Promise<SkillFileLookup> {
  let realRoot: string
  try {
    realRoot = await fs.realpath(templatesDir)
  } catch {
    return { ok: false, status: 404, message: `未找到塔型资料库 Skill 目录：${templatesDir}` }
  }
  const rootStat = await fs.stat(realRoot).catch(() => null)
  if (!rootStat || !rootStat.isDirectory()) {
    return { ok: false, status: 404, message: `塔型资料库 Skill 路径不是文件夹：${templatesDir}` }
  }
  const candidate = path.join(realRoot, ...relativePath.split('/'))
  let realFile: string
  try {
    realFile = await fs.realpath(candidate)
  } catch {
    return { ok: false, status: 404, message: `资源不存在：${relativePath}` }
  }
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`
  if (!realFile.toLowerCase().startsWith(prefix.toLowerCase())) {
    return { ok: false, status: 403, message: '拒绝访问：路径超出 Skill 模板目录' }
  }
  const fileStat = await fs.stat(realFile).catch(() => null)
  if (!fileStat || !fileStat.isFile()) {
    return { ok: false, status: 404, message: `资源不存在：${relativePath}` }
  }
  return { ok: true, filePath: realFile }
}

/** 校验 CAD 图纸文件名：只接受 templates/cad/ 下的单个 .dwg 文件名，不允许任何路径成分 */
export function normalizeCadFileName(input: string): string | null {
  const name = String(input ?? '').trim()
  if (!name || name.length > 200) return null
  if (name.startsWith('.')) return null
  if (path.posix.basename(name) !== name) return null
  if (!/\.dwg$/i.test(name)) return null
  for (let index = 0; index < name.length; index += 1) {
    if (name.charCodeAt(index) < 0x20) return null
    if (WINDOWS_FORBIDDEN_CHARS.includes(name[index] ?? '')) return null
  }
  return name
}

/**
 * 把「要打开的 CAD 文件名」限定到 templates/cad/ 下的真实 .dwg 文件。
 * 只做只读定位；打开由调用方走 shell.openPath（系统默认程序），不拼接命令。
 */
export async function resolveSkillCadFile(templatesDir: string, fileName: string): Promise<SkillFileLookup> {
  const safeName = normalizeCadFileName(fileName)
  if (!safeName) return { ok: false, status: 400, message: '图纸文件名不合法' }
  return resolveExistingSkillFile(templatesDir, `templates/cad/${safeName}`)
}

/** 必须在 app ready 之前调用：把自定义协议登记为安全的标准协议（localStorage 才可用） */
export function registerSkillSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SKILL_SCHEME,
      privileges: { standard: true, secure: true, stream: true }
    }
  ])
}

function textResponse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  })
}

/** app ready 之后调用：注册只读协议处理器，实时读取 templates 目录（不做缓存，更新文件后刷新即生效） */
export function registerSkillProtocolHandler(): void {
  protocol.handle(SKILL_SCHEME, async (request): Promise<Response> => {
    const requested = resolveSkillAssetRequest(request.url)
    if (!requested.ok || !requested.relativePath || !requested.mime) {
      logger.warn(`Skill 协议拒绝请求：${request.url} → ${requested.status} ${requested.message}`)
      return textResponse(requested.status, requested.message)
    }
    const found = await resolveExistingSkillFile(getTowerLibraryDir(), requested.relativePath)
    if (!found.ok) {
      logger.warn(`Skill 协议读取失败：${request.url} → ${found.status} ${found.message}`)
      return textResponse(found.status, found.message)
    }
    try {
      const data = await fs.readFile(found.filePath)
      const headers: Record<string, string> = {
        'content-type': requested.mime,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      }
      if (requested.mime.startsWith('text/html')) headers['content-security-policy'] = SKILL_PAGE_CSP
      return new Response(new Uint8Array(data), { status: 200, headers })
    } catch (error) {
      logger.error(`Skill 协议读取文件失败：${found.filePath}`, error)
      return textResponse(500, '文件读取失败')
    }
  })
  logger.info(`Skill 只读协议已注册：${SKILL_SCHEME}://${SKILL_HOST}/ → ${getTowerLibraryDir()}`)
}

export interface TowerLibraryProbe {
  available: boolean
  url: string
  skillDir: string
  message: string
}

/** 页面打开前的只读探测：目录/关键文件缺失时返回明确提示，不静默回退到别的目录 */
export async function probeTowerLibrary(): Promise<TowerLibraryProbe> {
  const skillDir = getTowerLibraryDir()
  const missing: string[] = []
  for (const relativePath of TOWER_LIBRARY_REQUIRED_FILES) {
    const found = await resolveExistingSkillFile(skillDir, relativePath)
    if (!found.ok) missing.push(relativePath)
  }
  if (missing.length > 0) {
    return {
      available: false,
      url: TOWER_LIBRARY_ENTRY,
      skillDir,
      message:
        `未找到塔型资料库 Skill 文件：${missing.join('、')}。` +
        `请确认目录 ${skillDir} 下存在 cooling-tower-library 的文件（templates\\tower-library.html、templates\\excel-import.js、templates\\vendor\\xlsx.full.min.js、templates\\data\\towers-data.js、templates\\data\\cad-drawings.js）；` +
        '如 Skill 放在其他位置，可设置环境变量 LCTERA_TOWER_LIBRARY_DIR 指向 cooling-tower-library 目录后重启客户端。'
    }
  }
  return { available: true, url: TOWER_LIBRARY_ENTRY, skillDir, message: '' }
}