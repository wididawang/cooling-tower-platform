import ComingSoon from '@renderer/components/ComingSoon'

/** 板件清单：按图纸登记板件（材质、板厚、尺寸、数量），功能未开发，先留入口 */
export default function PartsPage(): JSX.Element {
  return (
    <ComingSoon
      title="板件清单"
      summary="按图纸登记每一块板件，替代现在手写在纸上的拆解表；登记完自动算出这块板要用多少料、切几刀。"
      bullets={[
        '按图纸登记材质、板厚、长宽尺寸与数量，对称件一眼看出来',
        '同项目同类板件自动合并合计，按塔型卡自动带出规格',
        '和「切割批次」联动：登记完直接排批次，不用再抄一遍'
      ]}
    />
  )
}
