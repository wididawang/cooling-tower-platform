export interface LoadingStateProps {
  label?: string
  variant?: 'inline' | 'skeleton'
  rows?: number
}

/** 加载态：inline = 转圈 + 文字；skeleton = 若干浅灰占位条（不做闪光动画） */
export function LoadingState({ label = '正在读取…', variant = 'inline', rows = 5 }: LoadingStateProps): JSX.Element {
  if (variant === 'skeleton') {
    return (
      <div className="v4-skel" role="status" aria-label={label}>
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="v4-skel-row" style={{ width: `${index % 3 === 2 ? 62 : 100}%` }} />
        ))}
      </div>
    )
  }
  return (
    <div className="v4-loading" role="status">
      <span className="v4-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}