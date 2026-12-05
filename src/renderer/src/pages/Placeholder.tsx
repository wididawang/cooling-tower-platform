interface PlaceholderProps {
  title: string
  summary: string
}

/** 后续模块占位页：P0 只把入口留出来，功能进 P1~P5 */
export default function Placeholder({ title, summary }: PlaceholderProps): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[15px] font-semibold text-slate-800">{title}</h1>
      <div className="card flex flex-col items-center px-6 py-16 text-center">
        <span className="rounded bg-[#fdf3e3] px-2 py-1 text-[12px] text-[#a4670f]">P1 待开发</span>
        <div className="mt-3 text-[13px] text-slate-600">本期 P0 只交付骨架，这个模块的功能还没开始做。</div>
        <div className="mt-1 max-w-[520px] text-[12px] leading-5 text-slate-400">{summary}</div>
      </div>
    </div>
  )
}
