// 在线壁纸：通过主进程 IPC 调用 Wallhaven 免费公开 API（仅 SFW 安全内容、横屏 1080p 以上），
// 点选缩略图后下载原图到本机 userData/wallpapers，并把压缩后的背景保存到外观设置。
import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '@renderer/components/v4'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { useAppearance } from '@renderer/store/appearanceStore'
import { compressImageDataUrl } from '@renderer/utils/imageCompress'
import type { WallpaperItem, WallpaperSearchResult } from '@shared/types'
import './online-wallpaper.css'

export function OnlineWallpaperPicker(): JSX.Element {
  const appearance = useAppearance()
  const [query, setQuery] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [result, setResult] = useState<WallpaperSearchResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [savedPath, setSavedPath] = useState('')
  const reqSeq = useRef(0)

  const load = async (keyword: string, page: number): Promise<void> => {
    const seq = ++reqSeq.current
    setLoading(true)
    setError('')
    try {
      const res = await window.api.wallpaper.search({ query: keyword || undefined, page })
      if (seq !== reqSeq.current) return
      if (!res.ok) {
        setError(res.error)
        return
      }
      setActiveQuery(keyword)
      setResult(res.data)
    } catch {
      if (seq === reqSeq.current) setError('在线壁纸暂时无法访问，请检查网络后重试')
    } finally {
      if (seq === reqSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    void load('', 1)
    return () => {
      reqSeq.current += 1
    }
  }, [])

  const handleSearch = (): void => {
    if (loading || busyId) return
    void load(query.trim(), 1)
  }

  const handleApply = async (item: WallpaperItem): Promise<void> => {
    if (busyId) return
    setBusyId(item.id)
    setError('')
    setSavedPath('')
    try {
      const res = await window.api.wallpaper.download({ id: item.id, url: item.fullUrl })
      if (!res.ok) {
        setError(res.error)
        toastError(res.error)
        return
      }
      const dataUrl = await compressImageDataUrl(res.data.dataUrl)
      const previous = {
        bgImage: appearance.bgImage,
        bgImageName: appearance.bgImageName,
        bgKind: appearance.bgKind,
        fit: appearance.fit
      }
      appearance.patch({
        bgImage: dataUrl,
        bgImageName: `Wallhaven · ${item.resolution || item.id}`,
        bgKind: 'image',
        fit: 'cover'
      })
      if (!appearance.save()) {
        appearance.patch(previous)
        appearance.save()
        toastError('壁纸已下载，但图片太大存不进本机设置，请换一张分辨率低一些的')
        return
      }
      const mb = Math.max(0.1, Math.round((res.data.bytes / 1024 / 1024) * 10) / 10)
      setSavedPath(res.data.localPath)
      toastSuccess(`已下载 ${mb}MB 原图到本机，并设为桌面背景`)
    } catch {
      toastError('壁纸图片处理失败，换一张试试')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="onlinewp">
      <div className="onlinewp-bar">
        <input
          type="search"
          value={query}
          maxLength={60}
          placeholder="搜索壁纸关键词（英文更全，如 starry / mountain / tech）"
          aria-label="搜索在线壁纸"
          disabled={loading || Boolean(busyId)}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleSearch()
          }}
        />
        <PrimaryButton size="sm" icon={<Search size={13} aria-hidden="true" />} loading={loading} onClick={handleSearch}>
          搜索
        </PrimaryButton>
      </div>

      {error ? (
        <div className="onlinewp-error" role="alert">
          <span>{error}</span>
          <SecondaryButton size="sm" onClick={() => void load(activeQuery, result?.page ?? 1)}>
            重试
          </SecondaryButton>
        </div>
      ) : null}

      {loading && !result ? <div className="onlinewp-empty">正在加载壁纸…</div> : null}
      {!loading && result && result.items.length === 0 ? (
        <div className="onlinewp-empty">没有找到匹配的横屏高清壁纸，换个关键词试试。</div>
      ) : null}

      {result && result.items.length > 0 ? (
        <>
          <div className="onlinewp-grid" aria-busy={loading}>
            {result.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="onlinewp-tile"
                disabled={Boolean(busyId) || loading}
                title={`点击下载并设为桌面背景 · ${item.resolution}`}
                onClick={() => void handleApply(item)}
              >
                <img src={item.thumbUrl} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} />
                <span className="onlinewp-res">{item.resolution}</span>
                <span className="onlinewp-action">{busyId === item.id ? '下载中…' : '设为背景'}</span>
              </button>
            ))}
          </div>
          <div className="onlinewp-foot">
            <span>
              第 {result.page} / {result.lastPage} 页 · 共 {result.total} 张 · 图源 Wallhaven（仅 SFW 安全内容，原图下载到本机壁纸目录）
            </span>
            <div className="onlinewp-pager">
              <SecondaryButton
                size="sm"
                disabled={loading || Boolean(busyId) || result.page <= 1}
                onClick={() => void load(activeQuery, result.page - 1)}
              >
                上一页
              </SecondaryButton>
              <SecondaryButton
                size="sm"
                disabled={loading || Boolean(busyId) || result.page >= result.lastPage}
                onClick={() => void load(activeQuery, result.page + 1)}
              >
                下一页
              </SecondaryButton>
            </div>
          </div>
        </>
      ) : null}

      {savedPath ? <div className="onlinewp-saved">原图已下载到本机：{savedPath}</div> : null}
    </div>
  )
}

export default OnlineWallpaperPicker