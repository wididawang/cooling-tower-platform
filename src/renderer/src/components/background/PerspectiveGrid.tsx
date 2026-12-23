/**
 * 第四层：3D 空间网格
 * 纯 CSS 3D 透视网格，位于画面底部远景；网格缓慢向近处流动，配合一道低透明度光线扫过。
 * 容器 pointer-events: none，不影响页面滚动与点击。
 */
export function PerspectiveGrid(): JSX.Element {
  return (
    <div className="dq-grid" aria-hidden="true">
      <div className="dq-grid-horizon" />
      <div className="dq-grid-stage">
        <div className="dq-grid-plane" />
      </div>
      <div className="dq-grid-sweep" />
    </div>
  )
}