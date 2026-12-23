import { Link } from 'react-router-dom'

export interface BreadcrumbItem {
  label: string
  to?: string
}

/** 面包屑：12px 辅助文字，分隔符 /，末项次级文字 */
export function Breadcrumb({ items }: { items: BreadcrumbItem[] }): JSX.Element {
  return (
    <nav className="v4-crumb" aria-label="面包屑">
      {items.map((item, index) => (
        <span key={`${item.label}-${index}`} className="inline-flex items-center gap-1.5">
          {index > 0 ? (
            <span className="text-tertiary" aria-hidden="true">
              /
            </span>
          ) : null}
          {item.to ? (
            <Link to={item.to}>{item.label}</Link>
          ) : (
            <span className={index === items.length - 1 ? 'text-secondary' : undefined}>{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  )
}