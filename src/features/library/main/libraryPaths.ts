import path from 'path'
import { AppError } from '@main/utils/result'

/**
 * 受管资料库存储路径规则（纯函数，不依赖 Electron）：
 * - storage_key 一律是相对资料库根目录的正斜杠路径，例如 files/<fileId>/v1.pdf；
 * - 文件实际名称与磁盘存储名称完全分离，磁盘上不保留用户原始绝对路径；
 * - 所有拼路径的动作都先过 normalizeStorageKey，禁止 .. 穿越、绝对路径、盘符。
 */

const SAFE_EXTENSION = /^[a-z0-9]{1,16}$/
const SAFE_FILE_ID = /^[A-Za-z0-9_-]{8,80}$/

export function resolveLibraryStorageRoot(rootDir: string): string {
  const text = (rootDir ?? '').trim()
  if (!text) throw new AppError('资料库存储目录未配置')
  if (!path.isAbsolute(text)) throw new AppError('资料库存储目录必须是绝对路径')
  return path.resolve(text)
}

/** 从文件名取扩展名（小写，不含点）；取不到或含非法字符返回 'bin' */
export function extensionFromFileName(fileName: string): string {
  const base = path.basename(fileName.trim())
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return 'bin'
  return sanitizeExtension(base.slice(dot + 1))
}

export function sanitizeExtension(extension: string): string {
  const text = extension.trim().replace(/^\.+/, '').toLowerCase()
  return SAFE_EXTENSION.test(text) ? text : 'bin'
}

export function mimeTypeForExtension(extension: string): string {
  switch (extension.toLowerCase()) {
    case 'pdf':
      return 'application/pdf'
    case 'doc':
      return 'application/msword'
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    case 'xls':
      return 'application/vnd.ms-excel'
    case 'xlsx':
    case 'xlsm':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    case 'ppt':
      return 'application/vnd.ms-powerpoint'
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    case 'txt':
      return 'text/plain'
    case 'csv':
      return 'text/csv'
    case 'json':
      return 'application/json'
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'zip':
      return 'application/zip'
    case 'dwg':
      return 'image/vnd.dwg'
    case 'dxf':
      return 'image/vnd.dxf'
    case 'step':
    case 'stp':
      return 'model/step'
    case 'stl':
      return 'model/stl'
    case 'iam':
    case 'ipt':
      return 'application/octet-stream'
    default:
      return 'application/octet-stream'
  }
}

/** 校验并规范化 storage_key：统一正斜杠，禁止绝对路径/盘符/空段/.. */
export function normalizeStorageKey(storageKey: string): string {
  const raw = (storageKey ?? '').trim().replace(/\\/g, '/')
  if (!raw) throw new AppError('资料库存储路径不能为空')
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new AppError('资料库存储路径必须是相对路径')
  const segments = raw.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') throw new AppError('资料库存储路径包含非法片段')
    if (segment.includes('\0') || segment.includes('\n') || segment.includes('\r')) {
      throw new AppError('资料库存储路径包含非法字符')
    }
  }
  return segments.join('/')
}

export function resolveStoragePath(storageKey: string, rootDir: string): string {
  const root = resolveLibraryStorageRoot(rootDir)
  const relative = normalizeStorageKey(storageKey)
  const target = path.resolve(root, ...relative.split('/'))
  const rel = path.relative(root, target)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AppError('资料库存储路径越出受管存储目录')
  }
  return target
}

function assertSafeFileId(fileId: string): string {
  const text = (fileId ?? '').trim()
  if (!SAFE_FILE_ID.test(text)) throw new AppError('资料库文件 ID 不合法')
  return text
}

export function buildFileStorageKey(fileId: string, versionNumber: number, extension: string): string {
  const id = assertSafeFileId(fileId)
  if (!Number.isInteger(versionNumber) || versionNumber < 1) throw new AppError('资料库文件版本号不合法')
  const ext = sanitizeExtension(extension)
  return normalizeStorageKey(`files/${id}/v${versionNumber}.${ext}`)
}

/** 派生解析文本的存储相对路径（按文件 + checksum 区分，内容变化自动生成新派生文件） */
export function buildDerivedKey(fileId: string, checksum: string): string {
  const id = assertSafeFileId(fileId)
  const sum = (checksum ?? '').trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(sum)) throw new AppError('资料库文件校验值不合法')
  return normalizeStorageKey(`derived/${id}.${sum.slice(0, 16)}.txt`)
}