import { app, net } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import type { WallpaperDownloadResult, WallpaperItem, WallpaperSearchResult } from '@shared/types'
import { handle } from '@main/ipc/registerIpc'

const WALLHAVEN_API = 'https://wallhaven.cc/api/v1/search'
const WALLHAVEN_IMAGE_HOST = 'w.wallhaven.cc'
const MAX_IMAGE_BYTES = 30 * 1024 * 1024

const searchSchema = z.object({
  query: z.string().trim().max(80).optional(),
  page: z.number().int().min(1).max(30).optional()
})

const downloadSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{1,16}$/i),
  url: z
    .string()
    .url()
    .max(500)
    .refine((value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'https:' && url.hostname === WALLHAVEN_IMAGE_HOST
      } catch {
        return false
      }
    }, '壁纸地址不合法')
})

interface WallhavenResponse {
  data?: Array<{
    id?: string
    resolution?: string
    category?: string
    path?: string
    thumbs?: { large?: string; original?: string }
  }>
  meta?: { current_page?: number; last_page?: number; total?: number }
}

async function searchWallpapers(input: z.infer<typeof searchSchema>): Promise<WallpaperSearchResult> {
  const query = input.query ?? ''
  const page = input.page ?? 1
  const params = new URLSearchParams({
    categories: '111',
    purity: '100',
    atleast: '1920x1080',
    ratios: '16x9,16x10,21x9',
    sorting: query ? 'relevance' : 'toplist',
    order: 'desc',
    page: String(page)
  })
  if (query) params.set('q', query)
  const response = await net.fetch(`${WALLHAVEN_API}?${params.toString()}`, {
    headers: { Accept: 'application/json' }
  })
  if (!response.ok) throw new Error(`壁纸源请求失败（HTTP ${response.status}），请稍后再试`)
  const json = (await response.json()) as WallhavenResponse
  const items: WallpaperItem[] = (json.data ?? [])
    .map((item): WallpaperItem | null => {
      const id = String(item.id ?? '')
      const thumbUrl = String(item.thumbs?.large ?? item.thumbs?.original ?? '')
      const fullUrl = String(item.path ?? '')
      if (!id || !thumbUrl.startsWith('https://') || !fullUrl.startsWith('https://')) return null
      return {
        id,
        thumbUrl,
        fullUrl,
        resolution: String(item.resolution ?? ''),
        category: String(item.category ?? '')
      }
    })
    .filter((item): item is WallpaperItem => item !== null)
  return {
    items,
    page: Number(json.meta?.current_page ?? page),
    lastPage: Math.max(1, Number(json.meta?.last_page ?? 1)),
    total: Math.max(0, Number(json.meta?.total ?? 0))
  }
}

async function downloadWallpaper(input: z.infer<typeof downloadSchema>): Promise<WallpaperDownloadResult> {
  const response = await net.fetch(input.url, { headers: { Accept: 'image/*' } })
  if (!response.ok) throw new Error(`壁纸下载失败（HTTP ${response.status}）`)
  const mime = String(response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!mime.startsWith('image/')) throw new Error('壁纸源返回的不是图片')
  const contentLength = Number(response.headers.get('content-length') ?? 0)
  if (contentLength > MAX_IMAGE_BYTES) throw new Error('壁纸文件超过 30MB，已取消下载')
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength > MAX_IMAGE_BYTES) throw new Error('壁纸文件超过 30MB，已取消下载')
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  const dir = path.join(app.getPath('userData'), 'wallpapers')
  await mkdir(dir, { recursive: true })
  const localPath = path.join(dir, `wallhaven-${input.id}.${ext}`)
  await writeFile(localPath, buffer)
  return {
    id: input.id,
    localPath,
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
    bytes: buffer.byteLength
  }
}

export function registerWallpaperIpc(): void {
  handle(CHANNELS.wallpaper.search, searchSchema, (input): Promise<WallpaperSearchResult> => searchWallpapers(input))
  handle(CHANNELS.wallpaper.download, downloadSchema, (input): Promise<WallpaperDownloadResult> => downloadWallpaper(input))
}