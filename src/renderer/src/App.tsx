import { useCallback, useEffect, useState } from 'react'
import { RouterProvider } from 'react-router-dom'
import type { AuditStatus } from '@shared/types'
import ConfirmHost from '@renderer/components/ConfirmHost'
import IssueDialog from '@renderer/components/IssueDialog'
import { BootSplash } from '@renderer/components/boot/BootSplash'
import Toast from '@renderer/components/Toast'
import { router } from '@renderer/router'
import { flushAllRows } from '@renderer/utils/rowFlush'
import { toastSuccess, toastWarning } from '@renderer/store/toastStore'

export default function App(): JSX.Element {
  // 启动动画：每次启动播放一次；设置页点「保存并预览」时重新播放。
  const [bootOpen, setBootOpen] = useState(true)
  const [bootKey, setBootKey] = useState(0)
  const closeBoot = useCallback(() => setBootOpen(false), [])

  useEffect(() => {
    const replay = (): void => {
      setBootKey((key) => key + 1)
      setBootOpen(true)
    }
    window.addEventListener('lctera-boot-preview', replay)
    return () => window.removeEventListener('lctera-boot-preview', replay)
  }, [])
  // 关窗前把在编辑的行落库，再放主进程关窗口。
  // 放在根上而不是某个页面里：用户可能停在别的页面点关闭。
  useEffect(() => {
    const off = window.api.app.onBeforeClose(() => {
      void flushAllRows()
        // 有些提交是「fire and forget」的 IPC，这里留一点时间让它真正写进库，再放主进程关窗
        .then(() => new Promise((resolve) => setTimeout(resolve, 300)))
        .finally(() => window.api.app.flushDone())
    })
    return off
  }, [])

  // 审计降级只做非阻断提示：业务结果已经成功，审计记录另行排队补写，不弹错误弹窗
  useEffect(() => {
    let wasDegraded = false
    const show = (status: AuditStatus): void => {
      if (status.state === 'degraded') {
        wasDegraded = true
        toastWarning('操作已完成；审计记录暂时写入失败，已排队稍后自动补写，业务数据不受影响')
      } else if (wasDegraded) {
        wasDegraded = false
        toastSuccess('审计记录补写完成，审计状态已恢复正常')
      }
    }
    const off = window.api.app.onAuditStatusChanged(show)
    void window.api.app.auditStatus().then((result) => {
      if (result.ok) show(result.data)
    })
    return off
  }, [])

  return (
    <>
      <RouterProvider router={router} />
      <Toast />
      <ConfirmHost />
      <IssueDialog />
      {bootOpen ? <BootSplash key={bootKey} onDone={closeBoot} /> : null}
    </>
  )
}