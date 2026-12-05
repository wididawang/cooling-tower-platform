import { useToastStore } from '@renderer/store/toastStore'

export default function Toast(): JSX.Element {
  const items = useToastStore((state) => state.items)
  const dismiss = useToastStore((state) => state.dismiss)

  return (
    <div className="pointer-events-none fixed right-4 top-14 z-50 flex w-[320px] flex-col gap-2">
      {items.map((item) => (
        <div
          key={item.id}
          className={`pointer-events-auto flex items-start gap-2 rounded border px-3 py-2 text-[12px] ${
            item.type === 'success'
              ? 'border-[#b7e0c4] bg-[#eef8f1] text-[#1e7a3f]'
              : 'border-[#f0c2bd] bg-[#fdf0ef] text-[#b1352a]'
          }`}
        >
          <span className="mt-[1px] shrink-0 font-medium">{item.type === 'success' ? '✓' : '!'}</span>
          <span className="flex-1 break-words leading-5">{item.text}</span>
          <button
            type="button"
            className="shrink-0 text-current opacity-60 hover:opacity-100"
            onClick={() => dismiss(item.id)}
            aria-label="关闭提示"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
