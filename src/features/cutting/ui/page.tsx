import ComingSoon from '@renderer/components/ComingSoon'

/** 切割批次：按批次出切割清单、拷 CAD、记录哪版切过，功能未开发，先留入口 */
export default function CuttingPage(): JSX.Element {
  return (
    <ComingSoon
      title="切割批次"
      summary="一张塔型可能有十几版 CAD，切之前要知道切的是哪一版。这一块管的就是批次：谁、哪天、切的哪版、切了哪些件。"
      bullets={[
        '一键建批次目录，把要切的 CAD 和切割文件拷进去',
        '生成切割清单并记校验值，文件被改过能立刻看出来',
        '同一项目多次切割记成批次历史，返工查得到原因'
      ]}
    />
  )
}
