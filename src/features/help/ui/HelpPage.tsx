import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { APP_VERSION } from '@shared/constants'
import { InfoCard, PageContainer, PageTitle, SecondaryButton } from '@renderer/components/v4'
import { FAQ_ITEMS, GLOSSARY, HELP_TOPICS, SHORTCUTS, getHelpTopic, helpKeyForPath } from './helpContent'

export default function HelpPage(): JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const topicParam = searchParams.get('topic')
  const selectedTopic = getHelpTopic(topicParam) ?? getHelpTopic(helpKeyForPath(location.pathname)) ?? HELP_TOPICS[0]

  const selectTopic = (key: string): void => {
    setSearchParams({ topic: key }, { replace: true })
  }

  const openShortcuts = (): void => {
    window.dispatchEvent(new CustomEvent('kelde:open-shortcuts'))
  }

  return (
    <PageContainer>
      <PageTitle
        title="帮助中心"
        description={`LCTERA · 当前版本 v${APP_VERSION} · 说明与字段口径以本机实际功能为准 · 页面帮助快捷键 F1`}
        actions={
          <SecondaryButton size="sm" onClick={openShortcuts}>
            快捷键 Ctrl /
          </SecondaryButton>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[220px_minmax(0,1fr)]">
        <InfoCard padding="sm" className="h-fit">
          <div className="px-1 pb-2 text-[11px] font-medium tracking-[0.12em] text-tertiary">按页面查看</div>
          <div className="space-y-1">
            {HELP_TOPICS.map((topic) => (
              <button
                key={topic.key}
                type="button"
                onClick={() => selectTopic(topic.key)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors ${
                  selectedTopic.key === topic.key
                    ? 'bg-brand-soft font-medium text-brand'
                    : 'text-secondary hover:bg-surface2 hover:text-primary'
                }`}
              >
                <span className="truncate">{topic.title}</span>
                <span className="shrink-0 text-[10px] text-tertiary">{topic.route}</span>
              </button>
            ))}
          </div>
        </InfoCard>

        <InfoCard
          title={selectedTopic.title}
          description={`路径：${selectedTopic.route}`}
          actions={
            selectedTopic.route !== '/help' ? (
              <SecondaryButton size="sm" onClick={() => navigate(selectedTopic.route)}>
                回到页面 →
              </SecondaryButton>
            ) : undefined
          }
        >
          <div className="rounded-xl border border-line bg-surface2/40 px-3 py-2.5">
            <div className="text-[11px] font-medium text-tertiary">这个页面做什么</div>
            <div className="mt-1 text-[13px] leading-6 text-primary">{selectedTopic.purpose}</div>
          </div>

          <div className="mt-4">
            <div className="text-[13px] font-semibold text-primary">操作步骤</div>
            <ol className="mt-2 space-y-2">
              {selectedTopic.steps.map((step, index) => (
                <li key={step} className="flex items-start gap-2.5 text-[12.5px] leading-5 text-secondary">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line bg-surface2 text-[11px] text-brand">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {selectedTopic.fields && selectedTopic.fields.length > 0 ? (
            <div className="mt-4">
              <div className="text-[13px] font-semibold text-primary">字段与口径</div>
              <div className="mt-2 overflow-hidden rounded-xl border border-line">
                <table className="w-full text-left">
                  <thead className="bg-surface2 text-[11px] text-tertiary">
                    <tr>
                      <th className="w-[190px] px-3 py-2 font-medium">字段</th>
                      <th className="px-3 py-2 font-medium">说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedTopic.fields.map((field) => (
                      <tr key={field.name} className="border-t border-line/60">
                        <td className="px-3 py-2 align-top text-[12px] text-primary">{field.name}</td>
                        <td className="px-3 py-2 align-top text-[12px] leading-5 text-secondary">{field.desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="mt-4">
            <div className="text-[13px] font-semibold text-primary">注意事项</div>
            <ul className="mt-2 space-y-1.5">
              {selectedTopic.notes.map((note) => (
                <li key={note} className="flex items-start gap-2 text-[12px] leading-5 text-secondary">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-warn" />
                  <span>{note}</span>
                </li>
              ))}
            </ul>
          </div>
        </InfoCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <InfoCard title="常见问题">
          <div className="space-y-2">
            {FAQ_ITEMS.map((item) => (
              <details key={item.question} className="group rounded-xl border border-line bg-surface2/30 px-3 py-2">
                <summary className="cursor-pointer list-none text-[12.5px] font-medium text-primary marker:hidden">
                  <span className="mr-2 text-brand">Q</span>
                  {item.question}
                </summary>
                <div className="mt-2 border-t border-line/60 pt-2 text-[12px] leading-6 text-secondary">{item.answer}</div>
              </details>
            ))}
          </div>
        </InfoCard>

        <div className="space-y-4">
          <InfoCard title="术语表" padding="sm">
            <div className="divide-y divide-line/70">
              {GLOSSARY.map((item) => (
                <div key={item.term} className="py-2 first:pt-0 last:pb-0">
                  <div className="text-[12.5px] font-medium text-primary">{item.term}</div>
                  <div className="mt-0.5 text-[11.5px] leading-5 text-secondary">{item.desc}</div>
                </div>
              ))}
            </div>
          </InfoCard>

          <InfoCard title="快捷键" padding="sm">
            <div className="space-y-1.5">
              {SHORTCUTS.map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="min-w-0 text-secondary">
                    {item.label}
                    <span className="ml-2 text-[11px] text-tertiary">{item.desc}</span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    {item.keys.map((key) => (
                      <kbd key={key} className="v4-kbd">
                        {key}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </InfoCard>
        </div>
      </div>
    </PageContainer>
  )
}