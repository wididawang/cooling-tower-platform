import { useRef, useState } from 'react'
import { Check, Image as ImageIcon, RotateCcw, Save, Trash2, Upload } from 'lucide-react'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { InfoCard, PrimaryButton, SecondaryButton } from '@renderer/components/v4'
import { BackgroundSettings } from '@renderer/components/background/BackgroundSettings'
import BootSettings from '@renderer/components/boot/BootSettings'
import {
  BG_PRESETS,
  SKINS,
  SOLID_PRESETS,
  computeBackdropStyle,
  useAppearance
} from '@renderer/store/appearanceStore'
import type { BgFit, BgKind, SkinId } from '@renderer/store/appearanceStore'

/**
 * 系统设置 → 外观设置（Liquid Glass）
 * - 主题：6 套皮肤（晶透白 / 午夜黑 / 钛金灰 / 深海蓝 / 极光 / 自定义）
 * - 桌面背景：主题默认 / 内置背景 / 上传图片（JPG PNG WEBP）/ 纯色；适应模式、位置、模糊、亮度、玻璃透明度
 * 所有修改即时生效（实时预览）并自动写入本机 localStorage，重启后保留。
 */

const ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'

const BG_KIND_OPTIONS: Array<{ id: BgKind; label: string }> = [
  { id: 'quantum', label: '动态科技' },
  { id: 'skin', label: '主题默认' },
  { id: 'preset', label: '内置背景' },
  { id: 'image', label: '上传图片' },
  { id: 'solid', label: '纯色' }
]

const FIT_OPTIONS: Array<{ id: BgFit; label: string; title: string }> = [
  { id: 'cover', label: '铺满', title: 'Cover：按比例缩放铺满整个窗口，可能裁掉边缘' },
  { id: 'contain', label: '完整', title: 'Contain：完整显示整张图片，空白处用深色补齐' },
  { id: 'center', label: '居中', title: 'Center：按原图尺寸居中显示' },
  { id: 'custom', label: '自定义位置', title: 'Custom：可拖动水平 / 垂直位置' }
]

const ACCENT_PRESETS = ['#2563eb', '#7c5cff', '#0ea5a4', '#e2725b', '#d9468f', '#3f8f4f', '#c58a1e', '#475569']

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = src
  })
}

/** 上传图片先在本地压缩（最长边 ≤ 2560px，JPEG 0.84），避免大图占内存 / 撑爆本机存储 */
async function compressImage(file: File): Promise<string> {
  const raw = await readFileAsDataUrl(file)
  const img = await loadImage(raw)
  const width = img.naturalWidth || img.width
  const height = img.naturalHeight || img.height
  if (!width || !height) return raw
  const maxSide = 2560
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const targetW = Math.max(1, Math.round(width * scale))
  const targetH = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d')
  if (!ctx) return raw
  ctx.drawImage(img, 0, 0, targetW, targetH)
  const compressed = canvas.toDataURL('image/jpeg', 0.84)
  return compressed.length < raw.length ? compressed : raw
}

function Segment<T extends string>({
  options,
  value,
  onChange
}: {
  options: Array<{ id: T; label: string; title?: string }>
  value: T
  onChange: (next: T) => void
}): JSX.Element {
  return (
    <div className="lg-segment" role="group">
      {options.map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.title}
          aria-pressed={value === item.id}
          data-active={value === item.id}
          className="lg-segment-btn"
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

function SliderRow({
  label,
  value,
  min,
  max,
  suffix,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  suffix: string
  onChange: (next: number) => void
}): JSX.Element {
  return (
    <div className="lg-slider-row">
      <span className="lg-slider-label">{label}</span>
      <input
        className="lg-range"
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="lg-slider-value">
        {value}
        {suffix}
      </span>
    </div>
  )
}

export default function AppearanceSettings(): JSX.Element {
  const a = useAppearance()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [bootOpen, setBootOpen] = useState(false)

  const bgStyle = computeBackdropStyle(a)
  const currentSkin = SKINS.find((item) => item.id === a.skin) ?? SKINS[0]
  const activePreset = BG_PRESETS.find((item) => item.id === a.presetId)

  const handleSkin = (skin: SkinId): void => {
    a.selectSkin(skin)
  }

  const handleReset = (): void => {
    a.resetBackground()
    toastSuccess('已恢复默认背景')
  }

  const handleSave = (): void => {
    const saved = a.save()
    if (saved) toastSuccess('外观设置已保存，重启后仍然生效')
    else toastError('保存失败：本机存储空间不足，请换一张更小的背景图片')
  }

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    const typeOk = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)
    if (!typeOk) {
      toastError('只支持 JPG、PNG、WEBP 格式的图片')
      return
    }
    if (file.size > 30 * 1024 * 1024) {
      toastError('图片超过 30MB，请压缩后再上传')
      return
    }
    setUploading(true)
    const previous = { bgImage: a.bgImage, bgImageName: a.bgImageName, bgKind: a.bgKind }
    try {
      const dataUrl = await compressImage(file)
      a.patch({ bgImage: dataUrl, bgImageName: file.name, bgKind: 'image' })
      if (!a.save()) {
        a.patch(previous)
        a.save()
        toastError('这张图片太大，存不进本机设置，请换一张小一点的图片')
      } else {
        toastSuccess('背景图片已更新并保存到本机')
      }
    } catch {
      toastError('图片读取失败，请换一张图片再试')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handleRemoveImage = (): void => {
    a.patch({ bgImage: null, bgImageName: null, bgKind: 'quantum' })
    toastSuccess('已移除背景图片，恢复为动态科技背景')
  }

  return (
    <>
      <BackgroundSettings />

      {/* ---------------- 主题 ---------------- */}
      <InfoCard
        title="主题"
        description="切换会改变玻璃材质、文字、边框、按钮、表格、图标与弹窗；点卡片即时生效。使用动态科技背景时，浅色主题会自动适配为深色玻璃保证可读性。"
      >
        <div className="lg-theme-grid" role="radiogroup" aria-label="外观主题">
          {SKINS.map((item) => {
            const active = a.skin === item.id
            const previewBg =
              item.id === 'custom'
                ? a.customDark
                  ? `linear-gradient(150deg, #161a26 0%, #0a0c13 100%)`
                  : `linear-gradient(150deg, #f6f8fc 0%, #e4ebf6 100%)`
                : `linear-gradient(150deg, ${item.swatch[0]} 0%, ${item.swatch[1]} 58%, ${item.swatch[0]} 100%)`
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-active={active}
                className="lg-theme-card"
                onClick={() => handleSkin(item.id)}
              >
                <div className="lg-theme-preview" data-dark={item.dark} style={{ background: previewBg }}>
                  <i className="lg-tp-side" />
                  <i className="lg-tp-card" />
                  <i
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      background: item.id === 'custom' ? a.customAccent : item.swatch[2],
                      alignSelf: 'center'
                    }}
                  />
                  {active ? (
                    <span className="lg-theme-check" aria-hidden="true">
                      <Check size={11} strokeWidth={3} />
                    </span>
                  ) : null}
                </div>
                <div className="lg-theme-name">
                  <span>{item.name}</span>
                  <span className="lg-theme-en">{item.en}</span>
                </div>
              </button>
            )
          })}
        </div>

        {a.skin === 'custom' ? (
          <div className="mt-4 rounded-[14px] border border-line bg-surface2/40 px-4 py-2">
            <div className="lg-field-row">
              <div>
                <div className="lg-field-label">自定义主色</div>
                <div className="lg-field-hint">用于按钮、选中态、链接和强调数字</div>
              </div>
              <div className="lg-field-ctl">
                {ACCENT_PRESETS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="lg-color-dot"
                    aria-label={`主色 ${color}`}
                    data-active={a.customAccent.toLowerCase() === color}
                    style={{ background: color }}
                    onClick={() => a.patch({ customAccent: color })}
                  />
                ))}
                <input
                  className="lg-color-input"
                  type="color"
                  aria-label="自定义主色"
                  value={a.customAccent}
                  onChange={(event) => a.patch({ customAccent: event.target.value })}
                />
              </div>
            </div>
            <div className="lg-field-row">
              <div>
                <div className="lg-field-label">自定义明暗</div>
                <div className="lg-field-hint">浅色适合白天办公，深色适合暗光环境</div>
              </div>
              <div className="lg-field-ctl">
                <Segment
                  options={[
                    { id: 'light', label: '浅色' },
                    { id: 'dark', label: '深色' }
                  ]}
                  value={a.customDark ? 'dark' : 'light'}
                  onChange={(next) => a.patch({ customDark: next === 'dark' })}
                />
              </div>
            </div>
          </div>
        ) : null}
      </InfoCard>

      {/* ---------------- 桌面背景 ---------------- */}
      <InfoCard title="桌面背景" description="背景图 / 渐变 / 纯色都会垫在玻璃模块下面，玻璃自动适配对比度。">
        <div className="lg-bg-preview mb-4" aria-label="背景实时预览" data-quantum={a.bgKind === 'quantum' ? 'true' : undefined}>
          {a.bgKind === 'quantum' ? <div className="dq-preview-aurora" aria-hidden="true" /> : null}
          <div className="lg-bg-preview-layer" style={bgStyle} />
          <div className="lg-bg-preview-veil" />
          <div className="lg-bg-preview-chip">
            <span className="v4-avatar" aria-hidden="true">
              K
            </span>
            <div className="min-w-0">
              <strong>液态玻璃实时预览</strong>
              <div>
                <span>
                  主题：{currentSkin.name}
                  {a.bgKind === 'quantum' ? ' · 动态科技背景' : null}
                  {a.bgKind === 'skin' ? ' · 主题默认背景' : null}
                  {a.bgKind === 'preset' && activePreset ? ` · ${activePreset.name}` : null}
                  {a.bgKind === 'image' ? ' · 自定义图片' : null}
                  {a.bgKind === 'solid' ? ' · 纯色' : null}
                </span>
              </div>
            </div>
            <PrimaryButton size="sm">示例按钮</PrimaryButton>
          </div>
        </div>

        <div className="lg-field-row">
          <div>
            <div className="lg-field-label">背景类型</div>
            <div className="lg-field-hint">默认为动态科技背景；也可以换成主题默认、内置背景、自己的图片或纯色</div>
          </div>
          <div className="lg-field-ctl">
            <Segment
              options={BG_KIND_OPTIONS}
              value={a.bgKind}
              onChange={(next) => {
                if (next === 'image' && !a.bgImage) {
                  a.patch({ bgKind: 'image' })
                  fileRef.current?.click()
                  return
                }
                a.patch({ bgKind: next })
              }}
            />
          </div>
        </div>

        {a.bgKind === 'preset' ? (
          <div className="lg-field-row">
            <div>
              <div className="lg-field-label">内置背景</div>
              <div className="lg-field-hint">随窗口自适应，不占内存</div>
            </div>
            <div className="lg-preset-grid w-full">
              {BG_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="lg-preset"
                  data-active={a.presetId === preset.id}
                  aria-pressed={a.presetId === preset.id}
                  onClick={() => a.patch({ presetId: preset.id })}
                >
                  <span className="lg-preset-swatch" style={{ background: preset.css }} />
                  <span className="lg-preset-name">{preset.name}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {a.bgKind === 'image' ? (
          <>
            <div className="lg-field-row">
              <div>
                <div className="lg-field-label">背景图片</div>
                <div className="lg-field-hint">支持 JPG / PNG / WEBP，上传后自动压缩到最长边 2560px 并保存在本机</div>
              </div>
              <div className="lg-field-ctl">
                {a.bgImageName ? (
                  <span className="lg-file-chip" title={a.bgImageName}>
                    <ImageIcon size={13} aria-hidden="true" />
                    <span>{a.bgImageName}</span>
                  </span>
                ) : null}
                <SecondaryButton
                  size="sm"
                  loading={uploading}
                  icon={<Upload size={13} aria-hidden="true" />}
                  onClick={() => fileRef.current?.click()}
                >
                  {a.bgImage ? '更换图片' : '上传图片'}
                </SecondaryButton>
                {a.bgImage ? (
                  <SecondaryButton size="sm" icon={<Trash2 size={13} aria-hidden="true" />} onClick={handleRemoveImage}>
                    移除
                  </SecondaryButton>
                ) : null}
              </div>
            </div>

            <div className="lg-field-row">
              <div>
                <div className="lg-field-label">适应模式</div>
                <div className="lg-field-hint">决定图片在窗口里的显示方式</div>
              </div>
              <div className="lg-field-ctl">
                <Segment options={FIT_OPTIONS} value={a.fit} onChange={(next) => a.patch({ fit: next })} />
              </div>
            </div>

            {a.fit === 'custom' ? (
              <div className="lg-field-row">
                <div>
                  <div className="lg-field-label">自定义位置</div>
                  <div className="lg-field-hint">0% 靠左 / 靠上，100% 靠右 / 靠下</div>
                </div>
                <div className="lg-slider-list w-full max-w-[460px]">
                  <SliderRow label="水平位置" value={a.posX} min={0} max={100} suffix="%" onChange={(v) => a.patch({ posX: v })} />
                  <SliderRow label="垂直位置" value={a.posY} min={0} max={100} suffix="%" onChange={(v) => a.patch({ posY: v })} />
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {a.bgKind === 'solid' ? (
          <div className="lg-field-row">
            <div>
              <div className="lg-field-label">纯色背景</div>
              <div className="lg-field-hint">选一个底色，或自己挑颜色</div>
            </div>
            <div className="lg-field-ctl">
              <div className="lg-solid-row">
                {SOLID_PRESETS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="lg-color-dot"
                    aria-label={`背景色 ${color}`}
                    data-active={a.solidColor.toLowerCase() === color}
                    style={{ background: color }}
                    onClick={() => a.patch({ solidColor: color })}
                  />
                ))}
                <input
                  className="lg-color-input"
                  type="color"
                  aria-label="自定义背景色"
                  value={a.solidColor}
                  onChange={(event) => a.patch({ solidColor: event.target.value })}
                />
              </div>
            </div>
          </div>
        ) : null}

        <div className="lg-field-row">
          <div>
            <div className="lg-field-label">画面微调</div>
            <div className="lg-field-hint">背景模糊和亮度只作用于背景层；玻璃透明度控制所有玻璃模块的厚薄</div>
          </div>
          <div className="lg-slider-list w-full max-w-[520px]">
            <SliderRow label="背景模糊" value={a.bgBlur} min={0} max={40} suffix="px" onChange={(v) => a.patch({ bgBlur: v })} />
            <SliderRow
              label="背景亮度"
              value={a.bgBrightness}
              min={60}
              max={140}
              suffix="%"
              onChange={(v) => a.patch({ bgBrightness: v })}
            />
            <SliderRow
              label="玻璃透明度"
              value={a.glassOpacity}
              min={25}
              max={95}
              suffix="%"
              onChange={(v) => a.patch({ glassOpacity: v })}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <span className="text-[11.5px] text-tertiary">
            修改即时预览并自动保存在本机；换电脑或重装程序不会带走。
          </span>
          <div className="flex items-center gap-2">
            <SecondaryButton size="sm" icon={<RotateCcw size={13} aria-hidden="true" />} onClick={handleReset}>
              恢复默认背景
            </SecondaryButton>
            <PrimaryButton size="sm" icon={<Save size={13} aria-hidden="true" />} onClick={handleSave}>
              保存设置
            </PrimaryButton>
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          aria-label="选择背景图片"
          onChange={(event) => void handleFile(event.target.files?.[0])}
        />
      </InfoCard>

      {/* ---------------- 启动动画 ---------------- */}
      <InfoCard
        title="启动动画"
        description="每次启动播放的开场动画：背景图自动生成线稿，可换背景图、头像并修改三段文字；保存后立即预览，下次启动仍然生效。"
      >
        <div className="lg-field-row">
          <div>
            <div className="lg-field-label">启动动画设置</div>
            <div className="lg-field-hint">
              图片保存在本机图片库（IndexedDB），文字保存在本机设置；只影响本机，不进数据库备份。
            </div>
          </div>
          <div className="lg-field-ctl">
            <SecondaryButton size="sm" onClick={() => setBootOpen(true)}>
              打开启动动画设置
            </SecondaryButton>
          </div>
        </div>
      </InfoCard>

      {bootOpen ? <BootSettings onClose={() => setBootOpen(false)} /> : null}
    </>
  )
}