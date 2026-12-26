import { ConfirmDialog } from '@renderer/components/v4'
import { resolveConfirm, useConfirmState } from '@renderer/store/confirmStore'

/** 全局只挂一份，接管所有 askConfirm 请求（V4 极简商务风样式） */
export default function ConfirmHost(): JSX.Element {
  const state = useConfirmState()
  return (
    <ConfirmDialog
      open={Boolean(state)}
      title={state?.options.title ?? ''}
      description={state?.options.description}
      impact={state?.options.impact}
      confirmLabel={state?.options.confirmLabel}
      level={state?.options.level}
      onCancel={() => resolveConfirm(false)}
      onConfirm={() => resolveConfirm(true)}
    />
  )
}