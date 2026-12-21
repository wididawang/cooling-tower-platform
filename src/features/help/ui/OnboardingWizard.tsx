import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Modal from '@renderer/components/Modal'
import { Stepper } from '@renderer/components/ui'
import type { AppInfo, Project, Settings } from '@shared/types'

interface OnboardingWizardProps {
  open: boolean
  onClose: () => void
}

const STEPS = ['确认数据位置', '建立第一个项目', '跨模块找资料'] as const

/**
 * 首次启动三步引导：只读确认本机数据位置、检查项目台账是否已有项目、给出跨模块入口。
 * 不写业务数据；是否完成只记录在渲染层 localStorage，可从帮助中心重新打开。
 */
export default function OnboardingWizard({ open, onClose }: OnboardingWizardProps): JSX.Element | null {
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [projects, setProjects] = useState<Project[] | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setStep(0)
    setLoading(true)
    setLoadError(null)
    setInfo(null)
    setSettings(null)
    setProjects(null)
    Promise.all([window.api.app.info(), window.api.settings.get(), window.api.project.list()])
      .then(([infoResult, settingsResult, projectResult]) => {
        if (cancelled) return
        const errors: string[] = []
        if (infoResult.ok) setInfo(infoResult.data)
        else errors.push(`应用信息：${infoResult.error}`)
        if (settingsResult.ok) setSettings(settingsResult.data)
        else errors.push(`设置：${settingsResult.error}`)
        if (projectResult.ok) setProjects(projectResult.data)
        else errors.push(`项目：${projectResult.error}`)
        setLoadError(errors.length > 0 ? errors.join('；') : null)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : '读取本机数据失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  if (!open) return null

  const go = (to: string): void => {
    onClose()
    navigate(to)
  }

  const finishAtHome = (): void => {
    onClose()
    navigate('/')
  }

  const footer = (
    <>
      <button type="button" className="btn-ghost mr-auto" onClick={onClose}>
        跳过引导
      </button>
      {step > 0 ? (
        <button type="button" className="btn" onClick={() => setStep((value) => value - 1)}>
          上一步
        </button>
      ) : null}
      {step < STEPS.length - 1 ? (
        <button type="button" className="btn-primary" onClick={() => setStep((value) => value + 1)}>
          下一步
        </button>
      ) : (
        <button type="button" className="btn-primary" onClick={finishAtHome}>
          完成并回到首页
        </button>
      )}
    </>
  )

  return (
    <Modal open={open} title="欢迎使用科尔德冷却设备技术平台" width={640} onClose={onClose} footer={footer}>
      <Stepper steps={STEPS} current={step} />

      <div className="mt-4 rounded-ctl border border-line bg-[#0b1b2a] px-4 py-3 text-[12px] leading-5 text-slate-500">
        {loading ? '正在读取本机数据位置与项目数量…' : '引导只读展示当前本机状态，不会改动任何参数、公式或历史数据。'}
      </div>

      {loadError ? (
        <div className="mt-3 rounded-ctl border border-[rgba(240,107,120,0.4)] bg-[rgba(240,107,120,0.08)] px-3 py-2 text-[12px] leading-5 text-[#ffb4bc]">
          部分信息读取失败：{loadError}。可以下一步后到设置页查看运行日志。
        </div>
      ) : null}

      {step === 0 ? (
        <div className="mt-4 space-y-3">
          <div className="text-[14px] font-semibold text-slate-800">第一步：确认本机数据位置</div>
          <div className="text-[12px] leading-5 text-slate-500">
            业务数据全部保存在本机。先核对下面三个真实路径；以后需要迁移或更改目录，请在「设置」里显式操作，程序不会静默换路径。
          </div>
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3 rounded-ctl border border-line bg-[#0c1f31] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">数据库文件</div>
                <div className="mono mt-1 break-all text-[12px] text-slate-800">{info ? info.dbPath : loading ? '读取中…' : '读取失败'}</div>
              </div>
              <span className="chip chip-cyan shrink-0">SQLite</span>
            </div>
            <div className="flex items-start justify-between gap-3 rounded-ctl border border-line bg-[#0c1f31] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">项目资料根目录</div>
                <div className="mono mt-1 break-all text-[12px] text-slate-800">{settings ? settings.rootDir : loading ? '读取中…' : '读取失败'}</div>
              </div>
              <span className="chip chip-muted shrink-0">项目目录</span>
            </div>
            <div className="flex items-start justify-between gap-3 rounded-ctl border border-line bg-[#0c1f31] px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-[11px] text-slate-400">自动备份目录</div>
                <div className="mono mt-1 break-all text-[12px] text-slate-800">{info ? info.backupDir : loading ? '读取中…' : '读取失败'}</div>
              </div>
              <span className="chip chip-ok shrink-0">备份</span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>需要更改位置？</span>
            <button type="button" className="btn-ghost h-7 px-2 text-[12px]" onClick={() => go('/settings')}>
              去设置页 →
            </button>
          </div>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="mt-4 space-y-3">
          <div className="text-[14px] font-semibold text-slate-800">第二步：从第一个项目开始</div>
          <div className="rounded-ctl border border-line bg-[#0c1f31] px-4 py-4">
            {loading ? (
              <div className="text-[12px] text-slate-500">正在核对项目台账…</div>
            ) : projects && projects.length > 0 ? (
              <>
                <div className="text-[13px] text-slate-800">
                  项目台账里已有 <span className="num font-semibold text-brand">{projects.length}</span> 个项目。
                </div>
                <div className="mt-1 text-[12px] leading-5 text-slate-500">
                  可以进入台账查看已有项目，或新建一个项目。合同识别结果只是草稿，保存前请核对塔型、台数和客户。
                </div>
              </>
            ) : (
              <>
                <div className="text-[13px] text-slate-800">项目台账目前还没有项目。</div>
                <div className="mt-1 text-[12px] leading-5 text-slate-500">
                  点下面按钮进入项目台账，再点「+ 新建项目」手工填写，或把合同拖进页面顶部自动识别。
                </div>
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-primary" onClick={() => go('/projects?new=1')}>
                {projects && projects.length > 0 ? '新建项目' : '去新建第一个项目'}
              </button>
              <button type="button" className="btn" onClick={() => go('/projects')}>
                打开项目台账
              </button>
            </div>
          </div>
          <div className="text-[11px] leading-5 text-slate-400">
            不想现在建项目也可以点「下一步」；之后随时能从左侧导航进入项目台账。
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="mt-4 space-y-3">
          <div className="text-[14px] font-semibold text-slate-800">第三步：以后这样找资料</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              className="rounded-ctl border border-line bg-[#0c1f31] p-3 text-left transition-colors hover:border-brand/50 hover:bg-[#0f2438]"
              onClick={() => go('/products')}
            >
              <div className="text-[13px] font-medium text-slate-800">产品技术数据库</div>
              <div className="mt-1 text-[11px] leading-5 text-slate-400">查典型产品参数、历史版本，也可导入典型产品参数 Excel。</div>
            </button>
            <button
              type="button"
              className="rounded-ctl border border-line bg-[#0c1f31] p-3 text-left transition-colors hover:border-brand/50 hover:bg-[#0f2438]"
              onClick={() => go('/library')}
            >
              <div className="text-[13px] font-medium text-slate-800">技术资料管理</div>
              <div className="mt-1 text-[11px] leading-5 text-slate-400">按目录建立资料索引，管理技术档案；扫描不搬动原文件。</div>
            </button>
            <div className="rounded-ctl border border-line bg-[#0c1f31] p-3 sm:col-span-2">
              <div className="text-[13px] font-medium text-slate-800">全局搜索（Ctrl+K）</div>
              <div className="mt-1 text-[11px] leading-5 text-slate-400">
                在顶栏搜索框输入项目编号、客户、产品型号或资料关键词，匹配到结果后回车打开第一条。
              </div>
            </div>
          </div>
          <div className="text-[11px] leading-5 text-slate-400">
            每个页面右上角的「?」都可以打开本页帮助；按 F1 或到「帮助中心」可重看本引导、术语表和常见问题。
          </div>
        </div>
      ) : null}
    </Modal>
  )
}