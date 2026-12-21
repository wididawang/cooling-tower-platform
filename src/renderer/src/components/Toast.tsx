import { useToastStore } from '@renderer/store/toastStore'
import { ToastStack } from './ui/Toast'

export default function Toast(): JSX.Element {
  const items = useToastStore((state) => state.items)
  const dismiss = useToastStore((state) => state.dismiss)

  return <ToastStack items={items} onDismiss={dismiss} />
}