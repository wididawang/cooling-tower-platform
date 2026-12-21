import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, FileCode2, FileText, Layers3, Search } from 'lucide-react'
import type { DashboardOverview } from '@features/dashboard/types'

const ICONS = [FileText, BookOpen, FileCode2, Layers3]

export default function ReferenceLibraryBoard(): JSX.Element {
  const navigate = useNavigate()
  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [category, setCategory] = useState('all')
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    let cancelled = false
    window.api.dashboard
      .overview()
      .then((res) => {
        if (!cancelled && res.ok) setOverview(res.data)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const documents = overview?.documents
  const categories = useMemo(
    () => [...(documents?.byCategory ?? [])].sort((a, b) => b.count - a.count).slice(0, 6),
    [documents]
  )
  const activeCategoryName = categories.find((item) => item.name === category)?.name ?? category
  const recent = (documents?.recent ?? []).filter((doc) => category === 'all' || doc.category === activeCategoryName).slice(0, 4)

  const submitSearch = (): void => {
    const q = keyword.trim()
    navigate(q ? `/library?tab=docs&q=${encodeURIComponent(q)}` : '/library?tab=docs')
  }

  return (
    <section className="ref-board ref-lib-board" aria-label="技术资料库参考板">
      <div className="ref-lib-top">
        <div className="ref-lib-title">
          <b>技术资料库</b>
          <span>TECHNICAL KNOWLEDGE CENTER</span>
        </div>
        <div className="ref-lib-search">
          <Search size={14} />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitSearch()
            }}
            placeholder="搜索技术档案、图纸、手册…"
            aria-label="搜索技术资料"
          />
          <button type="button" onClick={submitSearch}>检索</button>
        </div>
        <div className="ref-lib-stats">
          <span>档案 <b>{documents?.total ?? '—'}</b></span>
          <span>有效 <b>{documents?.valid ?? '—'}</b></span>
          <span>缺失 <b>{documents?.missing ?? '—'}</b></span>
          <span>索引文件 <b>{overview?.library.totalFiles ?? '—'}</b></span>
        </div>
      </div>

      <div className="ref-lib-main">
        <aside className="ref-lib-cats">
          <div className="ref-product-rail-title">资料分类 / CATEGORY</div>
          <button type="button" className={`ref-lib-cat${category === 'all' ? ' active' : ''}`} onClick={() => setCategory('all')}>
            <span>全部文档</span>
            <em>{documents?.total ?? 0}</em>
          </button>
          {categories.map((item) => (
            <button
              key={item.name}
              type="button"
              className={`ref-lib-cat${category === item.name ? ' active' : ''}`}
              onClick={() => setCategory(item.name)}
            >
              <span title={item.name}>{item.name}</span>
              <em>{item.count}</em>
            </button>
          ))}
          <button type="button" className="ref-lib-cat" onClick={() => navigate('/library?tab=index')}>
            <span>资料全文索引</span>
            <em>→</em>
          </button>
        </aside>

        <div className="ref-lib-content">
          <div className="ref-lib-recommend">
            <b>近期更新 · {category === 'all' ? '全部文档' : category}</b>
            <span>点击卡片打开档案 · 共 {category === 'all' ? documents?.total ?? 0 : categories.find((c) => c.name === category)?.count ?? 0} 份</span>
          </div>
          <div className="ref-lib-cards">
            {recent.length ? (
              recent.map((doc, index) => {
                const Icon = ICONS[index % ICONS.length]
                return (
                  <button
                    key={doc.id}
                    type="button"
                    className="ref-lib-card"
                    onClick={() => navigate(`/library?tab=docs&doc=${doc.id}`)}
                    title={`${doc.title} · ${doc.category}${doc.version ? ` · ${doc.version}` : ''}`}
                  >
                    <span className={`ref-lib-card-icon c${index % 4}`}><Icon size={14} /></span>
                    <span className="ref-lib-card-title">{doc.title}</span>
                    <span className="ref-lib-card-meta">
                      <span>{doc.category}</span>
                      <b>{doc.version || '无版本'}</b>
                    </span>
                    <span className="ref-lib-card-thumb" aria-hidden="true" />
                  </button>
                )
              })
            ) : (
              [0, 1, 2, 3].map((index) => {
                const Icon = ICONS[index]
                return (
                  <button
                    key={`empty-${index}`}
                    type="button"
                    className="ref-lib-card ref-lib-card-placeholder"
                    onClick={() => navigate('/library?tab=docs')}
                    title="暂无技术档案，点击前往登记"
                  >
                    <span className={`ref-lib-card-icon c${index}`}><Icon size={14} /></span>
                    <span className="ref-lib-card-title">暂无技术档案</span>
                    <span className="ref-lib-card-meta">
                      <span>等待归档</span>
                      <b>—</b>
                    </span>
                    <span className="ref-lib-card-thumb" aria-hidden="true" />
                  </button>
                )
              })
            )}
          </div>
        </div>
      </div>

      <div className="ref-board-caption">
        <span><b>技术资料库</b> · 知识管理中心</span>
        <span>档案 {documents?.total ?? 0} · 索引文件 {overview?.library.totalFiles ?? 0}{overview?.library.lastScanAt ? ` · 最近扫描 ${overview.library.lastScanAt.slice(0, 16).replace('T', ' ')}` : ''}</span>
      </div>
    </section>
  )
}