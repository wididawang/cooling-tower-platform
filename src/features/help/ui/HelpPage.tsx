import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { APP_VERSION } from '@shared/constants'
import { PageTemplate } from '@renderer/components/ui'
import {
  CHANGELOG,
  FAQ_ITEMS,
  GLOSSARY,
  HELP_TOPICS,
  MODULE_GUIDES,
  ROADMAP_ITEMS,
  SHORTCUTS,
  getHelpTopic,
  helpKeyForPath
} from './helpContent'

function StatusChip({ status }: { status: 'available' | 'planned' }): JSX.Element {
  return status === 'available' ? <span className="chip chip-ok">已开放</span> : <span className="chip chip-warn">规划中 · 未开放</span>
}

export default function HelpPage(): JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const topicParam = searchParams.get('topic')
  const selectedTopic = getHelpTopic(topicParam) ?? getHelpTopic(helpKeyForPath(location.pathname)) ?? HELP_TOPICS[0]

  const selectTopic = (key: string): void => {
    setSearchParams({ topic: key }, { replace: true })
  }

  const openOnboarding = (): void => {
    window.dispatchEvent(new CustomEvent('kelde:open-onboarding'))
  }

  const openShortcuts = (): void => {
    window.dispatchEvent(new CustomEvent('kelde:open-shortcuts'))
  }

  const canOpenTopicPage = selectedTopic.route !== '/help' && !selectedTopic.route.includes(':')

  return (
    <PageTemplate
      variant="workflow"
      eyebrow="HELP CENTER"
      title="帮助中心"
      description={`当前版本 v${APP_VERSION} · 说明与字段口径以本机实际功能为准 · 页面帮助快捷键 F1`}
      actions={
        <>
          <button type="button" className="btn" onClick={openShortcuts}>
            快捷键 <span className="kbd ml-1">Ctrl /</span>
          </button>
          <button type="button" className="btn-primary" onClick={openOnboarding}>
            重新打开新手引导
          </button>
        </>
      }
    >

      {topicParam && selectedTopic.key !== 'help' ? (
        <div className="tech-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="text-[12px] text-slate-600">
            正在查看「<span className="font-medium text-slate-800">{selectedTopic.title}</span>」的帮助说明
          </div>
          <button type="button" className="btn h-7 px-2 text-[12px]" onClick={() => selectTopic('help')}>
            返回帮助首页
          </button>
        </div>
      ) : null}

      <section className="tech-panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[14px] font-semibold text-slate-800">快速开始</div>
            <div className="mt-0.5 text-[11px] text-slate-400">第一次使用按这四步走；每一步都进入当前版本真实可用的页面</div>
          </div>
          <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={openOnboarding}>
            重新打开三步引导
          </button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
          {[
            { step: '01', title: '确认数据位置', desc: '核对数据库、资料根目录和备份目录；需要更改时到设置页显式操作。', to: '/settings', action: '打开设置' },
            { step: '02', title: '建立项目台账', desc: '新建第一个项目，或拖入合同识别后人工核对塔型、台数和客户。', to: '/projects', action: '去项目台账' },
            { step: '03', title: '维护产品与资料', desc: '在产品技术数据库维护参数档案，在技术资料管理建立技术档案和资料索引。', to: '/products', action: '看产品数据库' },
            { step: '04', title: '每天从工作台开始', desc: '用任务中心安排待办，用快速收件箱随手记录，用日历看任务与采购节点。', to: '/tasks', action: '打开任务中心' }
          ].map((item) => (
            <div key={item.step} className="rounded-ctl border border-line bg-[#0c1f31] p-3">
              <div className="num text-[11px] font-semibold tracking-[0.12em] text-brand">{item.step}</div>
              <div className="mt-1 text-[13px] font-medium text-slate-800">{item.title}</div>
              <div className="mt-1 min-h-[40px] text-[11.5px] leading-5 text-slate-500">{item.desc}</div>
              <button type="button" className="btn mt-2 h-7 w-full px-2 text-[12px]" onClick={() => navigate(item.to)}>
                {item.action} →
              </button>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="tech-panel h-fit p-2">
          <div className="px-2 pb-1.5 pt-1 text-[11px] font-medium tracking-[0.12em] text-slate-400">按页面查看</div>
          <div className="max-h-[520px] space-y-0.5 overflow-y-auto pr-1">
            {HELP_TOPICS.map((topic) => (
              <button
                key={topic.key}
                type="button"
                onClick={() => selectTopic(topic.key)}
                className={`flex w-full items-center justify-between gap-2 rounded-ctl px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                  selectedTopic.key === topic.key
                    ? 'bg-[rgba(53,208,223,0.12)] font-medium text-slate-900'
                    : 'text-slate-500 hover:bg-[rgba(53,208,223,0.06)] hover:text-slate-800'
                }`}
              >
                <span className="truncate">{topic.title}</span>
                <span className="shrink-0 text-[10px] text-slate-400">{topic.route}</span>
              </button>
            ))}
          </div>
        </aside>

        <section className="tech-panel p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line/70 pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[16px] font-semibold text-slate-900">{selectedTopic.title}</h2>
                <span className="chip chip-cyan">页面说明</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400">路径：{selectedTopic.route}</div>
            </div>
            {canOpenTopicPage ? (
              <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={() => navigate(selectedTopic.route)}>
                回到页面 →
              </button>
            ) : null}
          </div>

          <div className="mt-3 rounded-ctl border border-line bg-[#0c1f31] px-3 py-2.5">
            <div className="section-label">这个页面做什么</div>
            <div className="mt-1 text-[13px] leading-6 text-slate-700">{selectedTopic.purpose}</div>
          </div>

          <div className="mt-4">
            <div className="text-[13px] font-semibold text-slate-800">操作步骤</div>
            <ol className="mt-2 space-y-2">
              {selectedTopic.steps.map((step, index) => (
                <li key={step} className="flex items-start gap-2.5 text-[12.5px] leading-5 text-slate-600">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line bg-[#0b1b2a] text-[11px] text-brand">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {selectedTopic.fields && selectedTopic.fields.length > 0 ? (
            <div className="mt-4">
              <div className="text-[13px] font-semibold text-slate-800">字段与口径</div>
              <div className="mt-2 overflow-hidden rounded-ctl border border-line">
                <table className="w-full text-left">
                  <thead className="bg-[#0c1f31] text-[11px] text-slate-400">
                    <tr>
                      <th className="w-[190px] px-3 py-2 font-medium">字段</th>
                      <th className="px-3 py-2 font-medium">说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedTopic.fields.map((field) => (
                      <tr key={field.name} className="border-t border-line/60">
                        <td className="px-3 py-2 align-top text-[12px] text-slate-700">{field.name}</td>
                        <td className="px-3 py-2 align-top text-[12px] leading-5 text-slate-500">{field.desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="mt-4">
            <div className="text-[13px] font-semibold text-slate-800">注意事项</div>
            <ul className="mt-2 space-y-1.5">
              {selectedTopic.notes.map((note) => (
                <li key={note} className="flex items-start gap-2 text-[12px] leading-5 text-slate-500">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#f2b84b]" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      <section className="tech-panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[14px] font-semibold text-slate-800">功能模块现状</div>
            <div className="mt-0.5 text-[11px] text-slate-400">只有标注“已开放”的模块提供真实数据入口；规划中模块不会生成假数据或假按钮</div>
          </div>
          <span className="chip chip-muted">共 {MODULE_GUIDES.length} 项</span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
          {MODULE_GUIDES.map((module) => (
            <div key={module.name} className="rounded-ctl border border-line bg-[#0c1f31] p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="text-[13px] font-medium text-slate-800">{module.name}</div>
                <StatusChip status={module.status} />
              </div>
              <div className="mt-1 text-[11.5px] leading-5 text-slate-500">{module.description}</div>
              {module.status === 'available' && module.route ? (
                <button type="button" className="btn-ghost mt-1 h-7 px-2 text-[12px]" onClick={() => navigate(module.route ?? '/')}>
                  进入模块 →
                </button>
              ) : (
                <div className="mt-2 border-t border-line/70 pt-2 text-[11px] leading-5 text-slate-400">
                  前置条件：{module.precondition}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="tech-panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[14px] font-semibold text-slate-800">数据安全与常见故障</div>
            <div className="mt-0.5 text-[11px] text-slate-400">遇到异常先保护数据，再定位问题；不要手工删除数据库文件</div>
          </div>
          <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={() => navigate('/settings')}>
            去设置页看备份与日志 →
          </button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
          {[
            { title: '先备份再改动', desc: '升级、恢复或批量导入前先确认最新备份；迁移前备份失败会阻断升级，不会硬改数据库。' },
            { title: '恢复前先检查', desc: '在设置页先查看备份包含哪些业务数据；恢复在下次启动生效，并会先保护性备份当前数据库。' },
            { title: '原文件只登记不搬运', desc: '技术资料索引扫描只登记来源目录路径；清理索引记录不等于删除磁盘原文件。' },
            { title: '异常先看运行日志', desc: '页面报错、备份失败或数据位置异常时，到设置 → 运行日志看最后几行，再决定是否重试或恢复。' }
          ].map((item) => (
            <div key={item.title} className="rounded-ctl border border-line bg-[#0c1f31] p-3">
              <div className="text-[12.5px] font-medium text-slate-800">{item.title}</div>
              <div className="mt-1.5 text-[11.5px] leading-5 text-slate-500">{item.desc}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <section className="tech-panel p-4">
          <div className="text-[14px] font-semibold text-slate-800">常见问题</div>
          <div className="mt-2 space-y-2">
            {FAQ_ITEMS.map((item) => (
              <details key={item.question} className="group rounded-ctl border border-line bg-[#0c1f31] px-3 py-2">
                <summary className="cursor-pointer list-none text-[12.5px] font-medium text-slate-700 marker:hidden">
                  <span className="mr-2 text-brand">Q</span>
                  {item.question}
                </summary>
                <div className="mt-2 border-t border-line/60 pt-2 text-[12px] leading-6 text-slate-500">{item.answer}</div>
              </details>
            ))}
          </div>
        </section>

        <div className="space-y-4">
          <section className="tech-panel p-4">
            <div className="text-[14px] font-semibold text-slate-800">术语表</div>
            <div className="mt-2 divide-y divide-[rgba(41,68,90,0.5)]">
              {GLOSSARY.map((item) => (
                <div key={item.term} className="py-2 first:pt-0 last:pb-0">
                  <div className="text-[12.5px] font-medium text-slate-800">{item.term}</div>
                  <div className="mt-0.5 text-[11.5px] leading-5 text-slate-500">{item.desc}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="tech-panel p-4">
            <div className="text-[14px] font-semibold text-slate-800">快捷键</div>
            <div className="mt-2 space-y-1.5">
              {SHORTCUTS.map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="min-w-0 text-slate-600">
                    {item.label}
                    <span className="ml-2 text-[11px] text-slate-400">{item.desc}</span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {item.keys.map((key) => (
                      <kbd key={key} className="kbd">
                        {key}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <section className="tech-panel p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[14px] font-semibold text-slate-800">后续路线图（尚未开放）</div>
            <div className="mt-0.5 text-[11px] text-slate-400">以下为 V2.0 / V3.0 规划中尚未交付的能力，不属于当前版本可用功能</div>
          </div>
          <span className="chip chip-muted">未排期或待实施</span>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          {ROADMAP_ITEMS.map((item) => (
            <div key={item.title} className="rounded-ctl border border-dashed border-line bg-[#0b1b2a] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-medium text-slate-700">{item.title}</div>
                <span className="chip chip-muted">{item.status}</span>
              </div>
              <div className="mt-1.5 text-[11.5px] leading-5 text-slate-500">{item.reason}</div>
              <div className="mt-1.5 text-[11px] leading-5 text-slate-400">前置条件：{item.precondition}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="tech-panel p-4">
        <div className="text-[14px] font-semibold text-slate-800">更新日志（What's New）</div>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
          {CHANGELOG.map((entry) => (
            <div key={entry.version} className="rounded-ctl border border-line bg-[#0c1f31] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold text-slate-800">
                  v{entry.version} · {entry.title}
                </div>
                <span className="num text-[11px] text-slate-400">{entry.date}</span>
              </div>
              <ul className="mt-2 space-y-1.5">
                {entry.items.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[11.5px] leading-5 text-slate-500">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brand/70" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </PageTemplate>
  )
}