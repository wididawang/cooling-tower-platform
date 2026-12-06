import { useToastStore } from '@renderer/store/toastStore'

export default function Toast(): JSX.Element {
  const items = useToastStore((state) => state.items)
  const dismiss = useToastStore((state) => state.dismiss)

  return (
    <div className="pointer-events-none fixed right-4 top-14 z-50 flex w-[320px] flex-col gap-2">
      {items.map((item) => (
        <div
          key={item.id}
          className={`pointer-events-auto flex animate-toast-in items-start gap-2 rounded-[8px] border border-l-[3px] px-3 py-2 text-[12px] shadow-[0_8px_24px_rgba(15,23,42,0.10)] ${
            item.type === 'success'
              ? 'border-[#dcf0e4] border-l-[#2fa46b] bg-[#f2faf5] text-[#1e7a3f]'
              : 'border-[#f6dcd8] border-l-[#c0392b] bg-[#fef4f3] text-[#b1352a]'
          }`}
        >
          <span className="mt-[1px] shrink-0 font-semibold">{item.type === 'success' ? '✓' : '!'}</span>
          <span className="flex-1 break-words leading-5">{item.text}</span>
          <button
            type="button"
            className="shrink-0 text-current opacity-60 transition-opacity hover:opacity-100"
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
