import { useEffect } from 'react'
import type { CSSProperties } from 'react'
import { computeBackdropStyle, isPresetDark, isSolidDark, useAppearance } from '@renderer/store/appearanceStore'

/**
 * 桌面背景层（Liquid Glass）：固定铺满窗口，位于所有玻璃模块之下。
 * - 背景类型（主题默认 / 内置 / 图片 / 纯色）、适应模式、位置来自 appearanceStore
 * - 模糊与亮度通过 CSS 变量 --backdrop-blur / --backdrop-brightness 控制（html 上由 store 写入）
 * - 换背景时靠 key 重新触发一次淡入过渡；不重复创建图片资源（只有一张 data URL）
 * - 额外算出背景明暗写到 <html data-bg-lum>：浅色皮肤遇到深色背景时自动切成深色玻璃 + 浅色文字
 */
export function AppBackdrop(): JSX.Element {
  const skin = useAppearance((state) => state.skin)
  const customDark = useAppearance((state) => state.customDark)
  const bgKind = useAppearance((state) => state.bgKind)
  const presetId = useAppearance((state) => state.presetId)
  const bgImage = useAppearance((state) => state.bgImage)
  const bgImageName = useAppearance((state) => state.bgImageName)
  const solidColor = useAppearance((state) => state.solidColor)
  const fit = useAppearance((state) => state.fit)
  const posX = useAppearance((state) => state.posX)
  const posY = useAppearance((state) => state.posY)
  const bgBrightness = useAppearance((state) => state.bgBrightness)

  const style: CSSProperties = computeBackdropStyle({ bgKind, presetId, bgImage, solidColor, fit, posX, posY })
  const layerKey = bgKind === 'image' ? `image:${bgImageName ?? ''}:${bgImage?.length ?? 0}` : `${bgKind}:${presetId}:${solidColor}`

  // 背景明暗：主题默认 / 内置 / 纯色可以直接判断；图片按缩小到 16x16 的平均亮度估算（含亮度系数）
  useEffect(() => {
    const root = document.documentElement
    const skinDark = skin === 'midnight' || skin === 'ocean' || skin === 'aurora' || (skin === 'custom' && customDark)
    if (bgKind === 'skin') {
      root.dataset.bgLum = skinDark ? 'dark' : 'light'
      return
    }
    if (bgKind === 'preset') {
      root.dataset.bgLum = isPresetDark(presetId) ? 'dark' : 'light'
      return
    }
    if (bgKind === 'solid') {
      root.dataset.bgLum = isSolidDark(solidColor) ? 'dark' : 'light'
      return
    }
    if (!bgImage) {
      root.dataset.bgLum = skinDark ? 'dark' : 'light'
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 16
        canvas.height = 16
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        ctx.drawImage(img, 0, 0, 16, 16)
        const data = ctx.getImageData(0, 0, 16, 16).data
        let sum = 0
        for (let i = 0; i < data.length; i += 4) {
          sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
        }
        const avg = sum / (data.length / 4)
        const effective = Math.min(1, (avg * bgBrightness) / 100)
        root.dataset.bgLum = effective < 0.46 ? 'dark' : 'light'
      } catch {
        root.dataset.bgLum = 'light'
      }
    }
    img.onerror = () => {
      if (!cancelled) root.dataset.bgLum = 'light'
    }
    img.src = bgImage
    return () => {
      cancelled = true
    }
  }, [skin, customDark, bgKind, presetId, solidColor, bgImage, bgBrightness])

  return (
    <div className="lg-backdrop" aria-hidden="true">
      <div key={layerKey} className="lg-backdrop-layer" style={style} />
      <div className="lg-backdrop-veil" />
    </div>
  )
}