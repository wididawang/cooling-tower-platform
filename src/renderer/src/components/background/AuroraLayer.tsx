/**
 * 第二层：动态极光
 * 4 组不同位置、不同周期、不同缓动曲线的渐变光团，蓝色 / 青色 / 紫色互相融合。
 * 只做 transform 与 opacity 动画（GPU 合成），不触发布局重排。
 */
export function AuroraLayer(): JSX.Element {
  return (
    <div className="dq-aurora" aria-hidden="true">
      <span className="dq-aurora-blob dq-blob-1" />
      <span className="dq-aurora-blob dq-blob-2" />
      <span className="dq-aurora-blob dq-blob-3" />
      <span className="dq-aurora-blob dq-blob-4" />
    </div>
  )
}