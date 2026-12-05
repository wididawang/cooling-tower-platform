/** 切割批次：按批次出切割清单、拷 CAD、记录哪版切过，功能未开发，先留入口 */
export default function CuttingPage(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[15px] font-semibold text-slate-800">切割批次</h1>
      <div className="card flex flex-col items-center px-6 py-16 text-center">
        <span className="rounded bg-[#fdf3e3] px-2 py-1 text-[12px] text-[#a4670f]">待开发</span>
        <div className="mt-3 max-w-[520px] text-[12px] leading-5 text-slate-400">
          一键生成批次目录、拷 CAD、出切割清单与校验值，记录哪版切过。
        </div>
      </div>
    </div>
  )
}
