import { useEffect } from 'react'
import { RouterProvider } from 'react-router-dom'
import AnalysisProgressDialog from '@renderer/components/AnalysisProgressDialog'
import ConfirmHost from '@renderer/components/ConfirmHost'
import IssueDialog from '@renderer/components/IssueDialog'
import StartupCurtain from '@renderer/components/StartupCurtain'
import Toast from '@renderer/components/Toast'
import { router } from '@renderer/router'
import { flushAllRows } from '@renderer/utils/rowFlush'

export default function App(): JSX.Element {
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

  return (
    <>
      <RouterProvider router={router} />
      <Toast />
      <ConfirmHost />
      <AnalysisProgressDialog />
      <IssueDialog />
      <StartupCurtain />
    </>
  )
}