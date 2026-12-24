// 界面动画设置：调整启动动画的标题/跳过提示文字、字号、播放速度、淡出时长与启用开关。
// 配置只存本机 localStorage；弹层配色走项目主题变量，浅色 / 深色皮肤都可用。
import { useEffect, useState } from 'react'
import { PrimaryButton, SecondaryButton } from '@renderer/components/v4'
import {
  BOOT_SKIP_MAX,
  BOOT_TITLE_MAX,
  DEFAULT_BOOT_CONFIG,
  loadBootConfig,
  saveBootConfig,
  type BootConfig
} from './bootConfig'
import './boot-settings.css'

interface Props {
  onClose: () => void
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5]

export function BootSettings({ onClose }: Props): JSX.Element {
  const [draft, setDraft] = useState<BootConfig>(loadBootConfig)
  const [notice, setNotice] = useState('修改只保存在这台设备，点「保存并预览」后会立即播放一次。')

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const patch = (next: Partial<BootConfig>): void => setDraft((prev) => ({ ...prev, ...next }))

  const reset = (): void => {
    setDraft({ ...DEFAULT_BOOT_CONFIG })
    setNotice('已恢复默认值，点「保存并预览」后生效。')
  }

  const save = (): void => {
    const result = saveBootConfig(draft)
    if (!result.ok) {
      setNotice(result.error)
      return
    }
    onClose()
    if (draft.enabled) window.dispatchEvent(new Event('lctera-boot-preview'))
  }

  const titleScalePct = Math.round(draft.titleScale * 100)

  return (
    <div
      className="bootset-mask"
      role="dialog"
      aria-modal="true"
      aria-label="界面动画设置"
      onClick={onClose}
    >
      <div className="bootset-card" onClick={(event) => event.stopPropagation()}>
        <div className="bootset-head">
          <div>
            <p className="bootset-kicker">INTERFACE ANIMATION</p>
            <h2>界面动画设置</h2>
          </div>
          <button type="button" className="bootset-close" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="bootset-desc">
          修改启动动画画面上的主标题与跳过提示文字，以及播放速度、淡出时长等参数。原片其他文字与画面保持不变。
        </p>

        <div className="bootset-fields">
          <label className="bootset-wide">
            <span>主标题</span>
            <input
              type="text"
              maxLength={BOOT_TITLE_MAX}
              value={draft.title}
              placeholder="留空则隐藏标题"
              onChange={(event) => patch({ title: event.target.value })}
            />
            <small>替换原片 ChatGPT 位置，最多 {BOOT_TITLE_MAX} 字；留空则只保留遮罩不显示文字</small>
          </label>

          <label>
            <span>主标题字号：{titleScalePct}%</span>
            <input
              className="bootset-range"
              type="range"
              min={70}
              max={130}
              step={5}
              value={titleScalePct}
              aria-label="主标题字号"
              onChange={(event) => patch({ titleScale: Number(event.target.value) / 100 })}
            />
            <small>范围 70% ~ 130%，默认 100%</small>
          </label>

          <label>
            <span>播放速度：{draft.playbackRate}×</span>
            <select
              value={draft.playbackRate}
              onChange={(event) => patch({ playbackRate: Number(event.target.value) })}
            >
              {SPEEDS.map((speed) => (
                <option key={speed} value={speed}>
                  {speed}× {speed === 1 ? '（原速）' : speed < 1 ? '（慢放）' : '（加快）'}
                </option>
              ))}
            </select>
            <small>原片 7.5 秒；调慢时最长等待时间会随之放宽</small>
          </label>

          <label className="bootset-wide">
            <span>跳过提示文字</span>
            <input
              type="text"
              maxLength={BOOT_SKIP_MAX}
              value={draft.skipHint}
              placeholder="留空则不显示提示"
              onChange={(event) => patch({ skipHint: event.target.value })}
            />
            <small>替换原片「ESC 跳过并打开 Codex」，最多 {BOOT_SKIP_MAX} 字；点击任意处或按 Esc 仍可跳过</small>
          </label>

          <label>
            <span>淡出时长：{draft.exitMs} ms</span>
            <input
              className="bootset-range"
              type="range"
              min={0}
              max={1000}
              step={20}
              value={draft.exitMs}
              aria-label="淡出时长"
              onChange={(event) => patch({ exitMs: Number(event.target.value) })}
            />
            <small>播放结束或跳过后，动画淡出用时</small>
          </label>

          <div className="bootset-checks">
            <label className="bootset-check">
              <input
                type="checkbox"
                checked={draft.showSkipHint}
                onChange={(event) => patch({ showSkipHint: event.target.checked })}
              />
              <span>显示跳过提示</span>
            </label>
            <label className="bootset-check">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => patch({ enabled: event.target.checked })}
              />
              <span>启用启动动画（关闭后直接进入业务界面）</span>
            </label>
          </div>
        </div>

        <p className="bootset-status" role="status">
          {notice}
        </p>
        <div className="bootset-actions">
          <SecondaryButton onClick={reset}>恢复默认</SecondaryButton>
          <SecondaryButton onClick={onClose}>取消</SecondaryButton>
          <PrimaryButton onClick={save}>保存并预览</PrimaryButton>
        </div>
      </div>
    </div>
  )
}

export default BootSettings