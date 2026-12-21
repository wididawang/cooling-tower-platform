import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { FavoriteItem, RecentViewItem } from '@shared/types'

/** 首页收藏与最近访问：只读 business.favorites 的真实本机记录，点击跳转对应路由 */
export default function FavoritesStrip(): JSX.Element | null {
  const navigate = useNavigate()
  const [favorites, setFavorites] = useState<FavoriteItem[]>([])
  const [recents, setRecents] = useState<RecentViewItem[]>([])

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.business.favorites.list(), window.api.business.favorites.recent(8)])
      .then(([fav, recent]) => {
        if (cancelled) return
        if (fav.ok) setFavorites(fav.data.slice(0, 8))
        if (recent.ok) setRecents(recent.data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  if (favorites.length === 0 && recents.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface1/60 px-3 py-2 text-[12px]">
      {favorites.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-tertiary">收藏</span>
          {favorites.map((item) => (
            <button
              key={item.id}
              type="button"
              className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11.5px] text-warning transition-colors hover:border-warning/70"
              onClick={() => navigate(item.route)}
            >
              ★ {item.title}
            </button>
          ))}
        </div>
      ) : null}
      {recents.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-tertiary">最近访问</span>
          {recents.slice(0, 6).map((item) => (
            <button
              key={item.id}
              type="button"
              className="max-w-[220px] truncate rounded-full border border-line bg-app-elevated px-2.5 py-0.5 text-[11.5px] text-secondary transition-colors hover:border-brand/50 hover:text-primary"
              onClick={() => navigate(item.route)}
            >
              {item.title}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}