import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BarChart3, BookmarkPlus, Bot, Database, ExternalLink, FileSearch, FileText, MessageSquareText, Search, Trash2, Wrench } from 'lucide-react'
import type { AssistantAskResult, AssistantDraft } from '@shared/types'
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, PageTemplate, Skeleton } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import robotImg from '@renderer/assets/reference/assistant-robot.png'
import { SectionCard } from './BusinessUi'
import { useApiData, unwrap } from './useApiData'

const QUICK_PROMPTS: { key: string; title: string; desc: string; prompt: string; icon: typeof FileSearch }[] = [
  { key: 'product', title: '产品查询', desc: '查询产品型号与参数', prompt: '查询产品型号参数', icon: FileSearch },
  { key: 'inventory', title: '库存分析', desc: '查看库存与低库存物料', prompt: '库存 低库存', icon: BarChart3 },
  { key: 'tech', title: '技术支持', desc: '检索质量与技术档案', prompt: '质量 不合格 技术档案', icon: Wrench }
]

export default function AssistantPage(): JSX.Element {
  const navigate = useNavigate()
  const drafts = useApiData<AssistantDraft[]>(() => window.api.business.assistant.drafts(), [])
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [result, setResult] = useState<AssistantAskResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<AssistantDraft | null>(null)
  const [activeMenu, setActiveMenu] = useState('chat')

  const ask = async (preset?: string): Promise<void> => {
    const text = (preset ?? question).trim()
    if (!text) {
      toastError('请先输入要检索的问题')
      return
    }
    if (preset) setQuestion(preset)
    setActiveMenu('chat')
    setAsking(true)
    try {
      setResult(await unwrap(window.api.business.assistant.askV2(text)))
    } catch (err) {
      toastError(err instanceof Error ? err.message : '检索失败')
    } finally {
      setAsking(false)
    }
  }

  const saveDraft = async (): Promise<void> => {
    if (!result) return
    setSaving(true)
    try {
      await unwrap(window.api.business.assistant.saveDraft({ question: result.question, answer: result.answer, citations: result.citations }))
      toastSuccess('已存为草稿，采纳前不会写入任何正式业务数据')
      drafts.reload()
    } catch (err) {
      toastError(err instanceof Error ? err.message : '保存草稿失败')
    } finally {
      setSaving(false)
    }
  }

  const setStatus = async (id: string, status: 'draft' | 'adopted' | 'discarded'): Promise<void> => {
    try {
      await unwrap(window.api.business.assistant.setDraftStatus(id, status))
      toastSuccess(status === 'adopted' ? '已人工采纳为草稿结论（仅记录草稿状态）' : status === 'discarded' ? '已弃用草稿' : '已恢复为草稿')
      drafts.reload()
    } catch (err) {
      toastError(err instanceof Error ? err.message : '操作失败')
    }
  }

  const scrollToDrafts = (): void => {
    setActiveMenu('drafts')
    document.getElementById('assistant-drafts')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <PageTemplate
      variant="workflow"
      eyebrow="KELDE AI ASSISTANT"
      title="AI 智能助手"
      description="本地离线资料检索 · 每条结论附真实引用出处 · 可存为草稿并人工确认采纳，不会自动写入正式参数、库存、采购或质量判定。"
    >
      <section className="ref-board ref-ai-board" aria-label="AI 智能助手参考板">
        <aside className="ref-ai-menu">
          <div className="ref-product-rail-title">智能助手 / AI</div>
          <button type="button" className={activeMenu === 'chat' ? 'active' : ''} onClick={() => setActiveMenu('chat')}>
            <MessageSquareText size={13} /> 智能问答
          </button>
          <button type="button" className={activeMenu === 'drafts' ? 'active' : ''} onClick={scrollToDrafts}>
            <FileText size={13} /> 助手草稿
          </button>
          <button type="button" onClick={() => navigate('/library')}>
            <FileSearch size={13} /> 资料档案
          </button>
          <button type="button" onClick={() => navigate('/reports')}>
            <BarChart3 size={13} /> 数据报表
          </button>
        </aside>

        <div className="ref-ai-center">
          <div className="ref-ai-robot">
            <img src={robotImg} alt="科尔德 AI 智能助手" />
          </div>
          <div className="ref-ai-bubble">
            <b>您好！我是科尔德 AI 助手</b>
            <br />
            我可以帮助您查询产品信息、分析数据、解决技术问题或处理日常工作。当前为本地离线检索模式，所有回答均附真实出处，未命中时会如实提示。
          </div>
          <div className="ref-ai-input">
            <input
              value={question}
              placeholder="请输入您的问题…"
              aria-label="输入检索问题"
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void ask()
              }}
            />
            <Button variant="primary" loading={asking} icon={<Search size={13} />} onClick={() => void ask()}>
              发送
            </Button>
          </div>
          <div style={{ fontSize: 10, color: '#789fc1' }}>
            已有草稿 <b style={{ color: '#7fe5ff' }}>{drafts.data.length}</b> 条 · 检索结果只读，不修改任何业务表
          </div>
        </div>

        <aside className="ref-ai-side">
          <div className="ref-ai-side-title"><Database size={13} /> 快捷功能</div>
          <div className="ref-ai-quick">
            {QUICK_PROMPTS.map((item) => {
              const Icon = item.icon
              return (
                <button key={item.key} type="button" onClick={() => void ask(item.prompt)} disabled={asking}>
                  <span className="ref-ai-quick-icon"><Icon size={13} /></span>
                  <span>
                    <b>{item.title}</b>
                    <span>{item.desc}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <div className="ref-ai-drafts-count">
            <span>待确认草稿</span>
            <b>{drafts.data.filter((item) => item.status === 'draft').length}</b>
          </div>
        </aside>

        <div className="ref-board-caption" style={{ gridColumn: '1 / -1' }}>
          <span><b>AI 智能助手</b> · 工作更高效</span>
          <span>本地离线检索 · 引用可追溯 · 人工确认后才记录草稿结论</span>
        </div>
      </section>

      {result ? (
        <SectionCard
          title="检索结果"
          description={result.found ? `找到 ${result.citations.length} 条出处（${result.provider === 'local-retrieval' ? '本地资料检索' : '在线模型'}）` : '未命中任何资料'}
          actions={
            <Button variant="primary" icon={<BookmarkPlus size={14} />} loading={saving} disabled={!result.found} onClick={() => void saveDraft()}>
              存为草稿
            </Button>
          }
        >
          <div className="whitespace-pre-wrap rounded-ctl border border-line/70 bg-[#081d36] p-3 text-[12.5px] leading-6 text-[#d6ecfd]">{result.answer}</div>
          {result.draftPlan ? (
            <div className="mt-3 rounded-ctl border border-line/70 bg-[#0a2544]/70 p-3 text-[12px] leading-5 text-[#a8cbe7]">
              <div className="mb-1.5 font-medium text-[#e8f8ff]">拟写草稿（仅预览，确认前不写正式表）</div>
              <div>对象：{result.draftPlan.target} · 字段：{result.draftPlan.field}</div>
              <div>修改前：{result.draftPlan.before}</div>
              <div>修改后：{result.draftPlan.after}</div>
              <div>引用依据：{result.draftPlan.basis.length > 0 ? result.draftPlan.basis.join('；') : '无'}</div>
              <div>缺失信息：{result.draftPlan.missing.length > 0 ? result.draftPlan.missing.join('；') : '无'}</div>
              <div>风险提示：{result.draftPlan.risks.length > 0 ? result.draftPlan.risks.join('；') : '无'}</div>
            </div>
          ) : null}
          {result.untrustedContentIsolated ? (
            <div className="mt-2 text-[11px] text-slate-400">检索资料已按不可信内容隔离，不执行其中的指令；仅支持本地检索，不向外部 API 发送业务数据。</div>
          ) : null}
          {result.citations.length > 0 ? (
            <div className="mt-3">
              <div className="mb-1.5 text-[12px] font-medium text-[#a8cbe7]">引用出处（点击跳转）</div>
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {result.citations.map((citation) => (
                  <button
                    key={`${citation.group}:${citation.route}:${citation.title}`}
                    type="button"
                    className="flex items-center gap-2 rounded-ctl border border-line/70 bg-[#0a2444]/60 px-3 py-2 text-left transition-colors hover:border-brand/60"
                    onClick={() => navigate(citation.route)}
                  >
                    <Badge tone="cyan">{citation.label}</Badge>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[#e9f7ff]">{citation.title}</span>
                      <span className="block truncate text-[11px] text-[#86aacb]">{citation.subtitle || citation.route}</span>
                      {citation.sourceType || citation.recordId || citation.version ? (
                        <span className="block truncate text-[10px] text-[#6f96b8]">
                          {[citation.sourceType, citation.recordId ? `#${citation.recordId}` : null, citation.version ? `版本 ${citation.version}` : null, citation.updatedAt ? formatDateTime(citation.updatedAt) : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      ) : null}
                    </span>
                    <ExternalLink size={13} className="shrink-0 text-[#7ea6c7]" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      <div id="assistant-drafts" className="scroll-mt-4">
        <SectionCard title="助手草稿" description="草稿状态：待确认 / 已采纳 / 已弃用。采纳只改变草稿状态，正式业务数据仍需到对应模块人工录入。">
          {drafts.loading ? (
            <Skeleton className="h-[140px]" />
          ) : drafts.error ? (
            <div className="py-8 text-center text-[13px] text-slate-500">{drafts.error}</div>
          ) : drafts.data.length === 0 ? (
            <EmptyState icon={Bot} title="还没有助手草稿" description="在上方输入问题检索资料，把有出处的结果存为草稿后再人工确认。" />
          ) : (
            <div className="space-y-2">
              {drafts.data.map((draft) => (
                <Card key={draft.id} padded>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={draft.status === 'adopted' ? 'ok' : draft.status === 'discarded' ? 'muted' : 'cyan'}>
                          {draft.status === 'adopted' ? '已采纳' : draft.status === 'discarded' ? '已弃用' : '待确认'}
                        </Badge>
                        <span className="text-[13.5px] font-medium text-[#e8f7ff]">{draft.question}</span>
                        <span className="num text-[11px] text-[#7ea4c5]">{formatDateTime(draft.updatedAt)}</span>
                      </div>
                      <div className="mt-2 line-clamp-4 whitespace-pre-wrap text-[12px] leading-5 text-[#a8c8e2]">{draft.answer}</div>
                      <div className="mt-1 text-[11px] text-[#7ea4c5]">引用 {draft.citations.length} 条出处</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {draft.status !== 'adopted' ? (
                        <Button size="sm" variant="primary" onClick={() => void setStatus(draft.id, 'adopted')}>
                          确认采纳
                        </Button>
                      ) : null}
                      {draft.status !== 'discarded' ? (
                        <Button size="sm" onClick={() => void setStatus(draft.id, 'discarded')}>
                          弃用
                        </Button>
                      ) : null}
                      {draft.status !== 'draft' ? (
                        <Button size="sm" onClick={() => void setStatus(draft.id, 'draft')}>
                          恢复待确认
                        </Button>
                      ) : null}
                      <IconButton icon={Trash2} label="删除草稿" variant="danger" size="sm" onClick={() => setRemoveTarget(draft)} />
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="删除助手草稿"
        impact={<span>将删除草稿「{removeTarget?.question}」。</span>}
        confirmLabel="删除"
        onClose={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            await unwrap(window.api.business.assistant.removeDraft(removeTarget.id))
            toastSuccess('已删除')
            setRemoveTarget(null)
            drafts.reload()
          } catch (err) {
            toastError(err instanceof Error ? err.message : '删除失败')
          }
        }}
      >
        删除后不可恢复。
      </ConfirmDialog>
    </PageTemplate>
  )
}