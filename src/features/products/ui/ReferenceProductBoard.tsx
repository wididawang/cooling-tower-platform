import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, FileText, Layers3, Pencil, Plus, Power, Trash2 } from 'lucide-react'
import type { CoolingProduct, CoolingProductDetail } from '@features/products/types'
import { formatDateTime } from '@renderer/utils/format'
import productImg from '@renderer/assets/reference/product-unit.png'
import cadImg from '@renderer/assets/reference/product-cad.png'

interface ReferenceProductBoardProps {
  products: CoolingProduct[]
  detail: CoolingProductDetail | null
  selectedCode: string | null
  seriesFilter: string
  onSeriesChange: (value: string) => void
  onSelect: (code: string) => void
  onCreate: () => void
  onEdit: () => void
  onToggleStatus: () => void
  onDelete: () => void
  onOpenDoc: (id: number) => void
}

type TabKey = 'params' | 'drawings' | 'attachments' | 'cases' | 'versions'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'params', label: '技术参数' },
  { key: 'drawings', label: '图纸' },
  { key: 'attachments', label: '相关附件' },
  { key: 'cases', label: '应用案例' },
  { key: 'versions', label: '版本历史' }
]

function display(value: string | number | null | undefined, suffix = ''): string | null {
  if (value == null || value === '') return null
  return `${value}${suffix}`
}

export default function ReferenceProductBoard(props: ReferenceProductBoardProps): JSX.Element {
  const { products, detail, selectedCode, seriesFilter, onSeriesChange, onCreate, onEdit, onToggleStatus, onDelete, onOpenDoc } = props
  const [tab, setTab] = useState<TabKey>('params')

  const product =
    (detail && detail.product.productCode === selectedCode ? detail.product : null) ??
    products.find((item) => item.productCode === selectedCode) ??
    products[0] ??
    null
  const currentDetail = product && detail?.product.productCode === product.productCode ? detail : null

  useEffect(() => {
    setTab('params')
  }, [product?.productCode])

  const seriesCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of products) {
      const key = item.series || '未分类'
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [products])

  const title = product
    ? product.productName || `${product.series || product.category} ${product.modelLabel} ${product.nominalTonnage}T`
    : '暂无产品型号'
  const specs: [string, string | number | null | undefined][] = product
    ? [
        ['产品编号', product.productCode],
        ['型号标识', product.modelLabel],
        ['产品系列', product.series],
        ['类别 / 塔型', product.category],
        ['名义吨位', `${product.nominalTonnage}T`],
        ['冷却量', product.coolingCapacity],
        ['实际总散热面积', product.actualTotalHeatAreaM2 != null ? `${product.actualTotalHeatAreaM2} m²` : null],
        ['外形尺寸', product.outerDimensions],
        ['辅助尺寸', product.auxiliaryDimensions],
        ['喷淋泵', product.sprayPump],
        ['风电机 / 风机', product.fan],
        ['备注', product.note]
      ]
    : []

  const docs = currentDetail?.documents ?? []
  const logs = currentDetail?.logs ?? []

  return (
    <section className="ref-board ref-products-board" aria-label="产品技术数据库参考板">
      <aside className="ref-product-rail">
        <div className="ref-product-rail-title">产品系列 / SERIES</div>
        <button type="button" className={`ref-product-cat${seriesFilter === 'all' ? ' active' : ''}`} onClick={() => onSeriesChange('all')}>
          <span>全部型号</span>
          <em>{products.length}</em>
        </button>
        {seriesCounts.map(([series, count]) => (
          <button
            key={series}
            type="button"
            className={`ref-product-cat${seriesFilter === series ? ' active' : ''}`}
            onClick={() => onSeriesChange(series === '未分类' ? 'all' : series)}
          >
            <span title={series}>{series}</span>
            <em>{count}</em>
          </button>
        ))}
      </aside>

      <div className="ref-product-visual">
        <img className="ref-product-photo" src={productImg} alt="工业冷水机组外观示意" />
        <span className="ref-product-photo-badge">
          {product ? `${product.modelLabel} · ${product.nominalTonnage}T` : '暂无型号'}
        </span>
        <span className="ref-product-visual-cap">产品展示示意 · 技术参数以右侧实时档案为准</span>
      </div>

      <div className="ref-product-detail">
        <div className="ref-product-title-row">
          <div className="min-w-0">
            <h2 title={title}>{title}</h2>
            <div className="code">{product ? product.productCode : '请先新增或导入产品型号'}</div>
          </div>
          <div className="ref-product-actions">
            {product ? (
              <>
                <button type="button" className="btn" onClick={onEdit}><Pencil size={12} /> 编辑</button>
                <button type="button" className="btn" onClick={onToggleStatus}><Power size={12} /> {product.status === 'active' ? '停用' : '启用'}</button>
                <button type="button" className="btn" onClick={onDelete}><Trash2 size={12} /> 删除</button>
              </>
            ) : null}
            <button type="button" className="btn-primary" onClick={onCreate}><Plus size={12} /> 新增产品</button>
          </div>
        </div>

        <div className="ref-product-tags">
          {product ? (
            <>
              <span className={`chip ${product.status === 'active' ? 'chip-ok' : 'chip-muted'}`}>{product.status === 'active' ? '在用' : '停用'}</span>
              <span className="chip chip-cyan">{product.series || '未分类'}</span>
              <span className="chip chip-blue">{product.category}</span>
              <span className="chip chip-purple">名义吨位 {product.nominalTonnage}T</span>
              {product.coolingCapacity ? <span className="chip chip-warn">冷却量 {product.coolingCapacity}</span> : null}
            </>
          ) : (
            <span className="chip chip-muted">暂无数据</span>
          )}
        </div>

        {product ? (
          <div className="ref-product-body">
            <div className="min-w-0">
              <div className="ref-product-tabs" role="tablist" aria-label="产品档案信息分类">
                {TABS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.key}
                    className={`ref-product-tab${tab === item.key ? ' active' : ''}`}
                    onClick={() => setTab(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === 'params' ? (
                <div className="ref-spec-grid">
                  {specs.map(([label, value]) => (
                    <div className="ref-spec-row" key={label}>
                      <span>{label}</span>
                      <b className={value ? '' : 'empty'} title={display(value) ?? '未填写'}>{display(value) ?? '未填写'}</b>
                    </div>
                  ))}
                </div>
              ) : null}

              {tab === 'drawings' ? (
                <div className="ref-product-list-mini">
                  {docs.length ? docs.slice(0, 5).map((doc) => (
                    <button key={doc.id} type="button" onClick={() => onOpenDoc(doc.id)}>
                      <span><FileText size={11} style={{ display: 'inline', marginRight: 5 }} />{doc.title}</span>
                      <span>{doc.category} · {doc.version || '无版本'}</span>
                    </button>
                  )) : <div className="ref-product-empty" style={{ minHeight: 96 }}>暂无关联图纸，可在技术资料库归档后关联</div>}
                </div>
              ) : null}

              {tab === 'attachments' ? (
                <div className="ref-product-list-mini">
                  {docs.length ? docs.slice(0, 5).map((doc) => (
                    <button key={doc.id} type="button" onClick={() => onOpenDoc(doc.id)}>
                      <span>{doc.title}</span>
                      <span>{doc.fileExt || '文档'} · {doc.status === 'valid' ? '有效' : '作废'}</span>
                    </button>
                  )) : <div className="ref-product-empty" style={{ minHeight: 96 }}>暂无关联附件</div>}
                </div>
              ) : null}

              {tab === 'cases' ? (
                <div className="ref-product-list-mini">
                  {product.note ? (
                    <div className="ref-spec-row" style={{ alignItems: 'flex-start', whiteSpace: 'normal' }}>
                      <span>应用备注</span>
                      <b style={{ whiteSpace: 'normal', textAlign: 'left' }}>{product.note}</b>
                    </div>
                  ) : <div className="ref-product-empty" style={{ minHeight: 96 }}>暂无应用案例记录</div>}
                </div>
              ) : null}

              {tab === 'versions' ? (
                <div className="ref-product-list-mini">
                  {logs.length ? logs.slice(0, 5).map((log) => (
                    <div key={log.id} className="ref-spec-row" style={{ alignItems: 'center' }}>
                      <span>{log.fieldLabel || log.action} · {formatDateTime(log.createdAt)}</span>
                      <b>{log.newValue ? String(log.newValue).slice(0, 18) : log.action}</b>
                    </div>
                  )) : <div className="ref-product-empty" style={{ minHeight: 96 }}>暂无修改历史</div>}
                </div>
              ) : null}
            </div>

            <div className="ref-cad-card">
              <img src={cadImg} alt="CAD 图纸视觉示意" />
              <div className="ref-cad-card-foot">
                <b>CAD 档案预览</b>
                <span>{docs.filter((doc) => /CAD|图纸/i.test(`${doc.category}${doc.title}`)).length} 份关联</span>
              </div>
              <div style={{ padding: '4px 7px 6px', fontSize: 9.5, color: '#7fa5c6', display: 'flex', alignItems: 'center', gap: 4 }}>
                <CheckCircle2 size={11} color="#52e0aa" /> 实时参数已同步
              </div>
            </div>
          </div>
        ) : (
          <div className="ref-product-empty">暂无产品档案，点击右上角「新增产品」或从 Excel 导入开始建立数据库。</div>
        )}
      </div>

      <div className="ref-board-caption" style={{ gridColumn: '1 / -1' }}>
        <span><b>产品技术数据库</b> · 精密工程档案</span>
        <span>型号 {products.length} · 在用 {products.filter((item) => item.status === 'active').length} · <Layers3 size={11} style={{ display: 'inline', verticalAlign: -2, marginRight: 3 }} />{seriesCounts.length} 个系列</span>
      </div>
    </section>
  )
}