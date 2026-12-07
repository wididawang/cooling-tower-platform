import { useToastStore } from '@renderer/store/toastStore'

export default function Toast(): JSX.Element {
  const items = useToastStore((state) => state.items)
  const dismiss = useToastStore((state) => state.dismiss)

  return (
    <div className="pointer-events-none fixed left-1/2 top-[40%] z-50 flex max-h-[80vh] w-[640px] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto">
      {items.map((item) => (
        <div
          key={item.id}
          className={`pointer-events-auto flex animate-toast-in items-start gap-3 rounded-[16px] border border-l-[6px] px-6 py-4 text-[24px] shadow-[0_16px_48px_rgba(15,23,42,0.14)] ${
            item.type === 'success'
              ? 'border-[#dcf0e4] border-l-[#2fa46b] bg-[#f2faf5] text-[#1e7a3f]'
              : 'border-[#f6dcd8] border-l-[#c0392b] bg-[#fef4f3] text-[#b1352a]'
          }`}
        >
          <span className="mt-[2px] shrink-0 text-[26px] font-semibold leading-9">
            {item.type === 'success' ? '✓' : '!'}
          </span>
          <span className="flex-1 break-words leading-9">{item.text}</span>
          <button
            type="button"
            className="shrink-0 text-[24px] leading-9 text-current opacity-60 transition-opacity hover:opacity-100"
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
