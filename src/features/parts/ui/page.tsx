/** 板件清单：按图纸登记板件（材质、板厚、尺寸、数量），功能未开发，先留入口 */
export default function PartsPage(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-[15px] font-semibold text-slate-800">板件清单</h1>
      <div className="card flex flex-col items-center px-6 py-16 text-center">
        <span className="rounded bg-[#fdf3e3] px-2 py-1 text-[12px] text-[#a4670f]">待开发</span>
        <div className="mt-3 max-w-[520px] text-[12px] leading-5 text-slate-400">
          按图纸登记板件：材质、板厚、尺寸、数量、对称件标记，自动合计。
        </div>
      </div>
    </div>
  )
}
