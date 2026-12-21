import { ConfirmDialog } from './ui/ConfirmDialog'
import { resolveConfirm, useConfirmState } from '@renderer/store/confirmStore'

/** 全局只挂一份，接管所有 askConfirm 请求 */
export default function ConfirmHost(): JSX.Element {
  const state = useConfirmState()
  return (
    <ConfirmDialog
      open={Boolean(state)}
      title={state?.options.title ?? ''}
      impact={state?.options.impact}
      confirmLabel={state?.options.confirmLabel}
      onClose={() => resolveConfirm(false)}
      onConfirm={() => resolveConfirm(true)}
    >
      {state?.options.description}
    </ConfirmDialog>
  )
}