import ComingSoon from '@renderer/components/ComingSoon'

/** 组装核对：按批次点件、缺件提示、现场拍照归档，功能未开发，先留入口 */
export default function AssemblyPage(): JSX.Element {
  return (
    <ComingSoon
      title="组装核对"
      summary="装车/发货前按批次点一遍件，少一件现场就得停。把这份核对表放平板上，边点边拍照，比在纸上打勾靠谱。"
      bullets={[
        '按采购清单和板件清单自动生成核对表，逐项打勾',
        '点完自动列缺件与补件备注，拍照直接归档到项目',
        '核对结果可打印、可导出，随货一起给客户'
      ]}
    />
  )
}
