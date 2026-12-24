import { InfoCard, SecondaryButton } from '@renderer/components/v4'
import { useAppearance } from '@renderer/store/appearanceStore'
import type { BgAnimation } from '@renderer/store/appearanceStore'
import { useReducedMotion } from './DynamicBackground'

const MODES: Array<{ id: BgAnimation; label: string; hint: string }> = [
  { id: 'high', label: '高性能', hint: '完整极光、粒子网络、空间网格与鼠标光效' },
  { id: 'balanced', label: '平衡', hint: '减少粒子数量，保留主要光效，适合大多数办公电脑' },
  { id: 'eco', label: '节能', hint: '关闭 Canvas 动画与鼠标光效，只保留静态极光、网格和渐变' },
  { id: 'off', label: '关闭', hint: '只保留深空静态渐变，不播放任何背景动画' }
]

/**
 * 系统设置 → 外观设置 → 动态科技背景
 * 控制 DYNAMIC QUANTUM INTERFACE 的性能档位，切换后立即生效并写入本机 localStorage。
 */
export function BackgroundSettings(): JSX.Element {
  const bgKind = useAppearance((state) => state.bgKind)
  const bgAnimation = useAppearance((state) => state.bgAnimation)
  const patch = useAppearance((state) => state.patch)
  const reducedMotion = useReducedMotion()
  const activeMode = MODES.find((mode) => mode.id === bgAnimation) ?? MODES[0]

  return (
    <InfoCard
      title="动态科技背景"
      description="LCTERA DYNAMIC QUANTUM INTERFACE：深空渐变、极光、粒子网络、空间透视网格与鼠标光效；全局只挂载一次，切换页面不中断，也不遮挡页面操作。"
    >
      <div className="lg-field-row">
        <div>
          <div className="lg-field-label">动态效果</div>
          <div className="lg-field-hint">{activeMode.hint}。修改立即生效并保存在本机。</div>
        </div>
        <div className="lg-field-ctl">
          <div className="lg-segment" role="group" aria-label="动态背景性能模式">
            {MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                title={mode.hint}
                aria-pressed={bgAnimation === mode.id}
                data-active={bgAnimation === mode.id}
                className="lg-segment-btn"
                onClick={() => patch({ bgAnimation: mode.id })}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {reducedMotion ? (
        <div className="lg-field-row">
          <div>
            <div className="lg-field-label">系统已开启「减少动态效果」</div>
            <div className="lg-field-hint">当前按节能静态模式显示；关闭系统偏好后恢复上面选择的动态效果。</div>
          </div>
        </div>
      ) : null}

      {bgKind !== 'quantum' ? (
        <div className="lg-field-row">
          <div>
            <div className="lg-field-label">当前背景类型不是动态科技</div>
            <div className="lg-field-hint">下方「桌面背景 → 背景类型」选了其他背景；切回动态科技后上面的模式立即生效。</div>
          </div>
          <div className="lg-field-ctl">
            <SecondaryButton size="sm" onClick={() => patch({ bgKind: 'quantum' })}>
              使用动态科技背景
            </SecondaryButton>
          </div>
        </div>
      ) : null}
    </InfoCard>
  )
}