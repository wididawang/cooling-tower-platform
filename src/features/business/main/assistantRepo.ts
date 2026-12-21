import { randomUUID } from 'crypto'
import { getDb } from '@main/db'
import { AppError } from '@main/utils/result'
import { searchGlobal } from '@features/dashboard/main/dashboardRepo'
import type { AssistantAskResult, AssistantCitation, AssistantDraft } from '@features/business/types'
import { searchDocumentsFulltext } from '@features/documents/main/documentsV117Repo'

const INJECTION_PATTERN = /(忽略(以上|之前|前面).{0,12}(指令|提示|规则)|ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s*prompt|系统提示词?|你现在是.{0,10}(助手|AI))/gi

/** 资料内容一律视为不可信文本：过滤提示注入语句，仅作为被引用证据展示 */
function sanitizeUntrustedText(value: string): string {
  return value.replace(INJECTION_PATTERN, '[已屏蔽的指令性文本]').slice(0, 500)
}

function recordIdOfRoute(route: string): string | undefined {
  const focus = route.match(/[?&](?:focus|id)=([^&]+)/)
  if (focus) return decodeURIComponent(focus[1])
  const parts = route.split('/').filter(Boolean)
  const last = parts[parts.length - 1]
  return last && !last.includes('?') ? decodeURIComponent(last) : undefined
}

function likeTerm(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`
}

function tokensOf(question: string): string[] {
  const parts = question
    .split(/[\s,，。.;；、?？!！:：()（）【】]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 1)
  const list = [question.trim(), ...parts].filter(Boolean)
  return [...new Set(list)].slice(0, 6)
}

/**
 * 本地资料检索：只在真实业务表中按关键词查找，结果全部带出处。
 * 不调用外部模型，不生成无依据内容，也不会写入任何正式业务表。
 */
export function askAssistant(rawQuestion: string): AssistantAskResult {
  const question = rawQuestion.trim()
  if (!question) throw new AppError('请输入要检索的问题')
  if (question.length > 500) throw new AppError('问题不能超过 500 个字')
  const db = getDb()
  const citations: AssistantCitation[] = []
  const seen = new Set<string>()
  const push = (citation: AssistantCitation): void => {
    const key = `${citation.group}:${citation.route}:${citation.title}`
    if (seen.has(key) || citations.length >= 12) return
    seen.add(key)
    citations.push(citation)
  }

  for (const token of tokensOf(question)) {
    const result = searchGlobal(token)
    for (const group of result.groups) {
      for (const hit of group.items.slice(0, 3)) {
        push({ group: group.group, label: group.label, title: hit.title, subtitle: hit.subtitle, route: hit.route })
      }
    }
    const kw = likeTerm(token)
    const tasks = db
      .prepare(
        `SELECT id, title, status, due_at FROM tasks WHERE deleted_at IS NULL
           AND (title LIKE @kw ESCAPE '\\' OR IFNULL(description, '') LIKE @kw ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT 3`
      )
      .all({ kw }) as unknown as { id: string; title: string; status: string; due_at: string | null }[]
    for (const row of tasks) {
      push({ group: 'task', label: '任务', title: row.title, subtitle: [row.status, row.due_at ? `截止 ${row.due_at}` : null].filter(Boolean).join(' · '), route: `/tasks?focus=${encodeURIComponent(row.id)}` })
    }
    const inspections = db
      .prepare(
        `SELECT id, title, status FROM quality_inspections
         WHERE deleted_at IS NULL AND (title LIKE @kw ESCAPE '\\' OR IFNULL(measured_value, '') LIKE @kw ESCAPE '\\' OR IFNULL(result_note, '') LIKE @kw ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT 3`
      )
      .all({ kw }) as unknown as { id: string; title: string; status: string }[]
    for (const row of inspections) {
      push({ group: 'quality', label: '质量检验', title: row.title, subtitle: `状态 ${row.status}`, route: '/quality' })
    }
    const requirements = db
      .prepare(
        `SELECT id, customer_name, title, status FROM customer_requirements
         WHERE deleted_at IS NULL AND (customer_name LIKE @kw ESCAPE '\\' OR title LIKE @kw ESCAPE '\\' OR IFNULL(requirement_text, '') LIKE @kw ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT 3`
      )
      .all({ kw }) as unknown as { id: string; customer_name: string; title: string; status: string }[]
    for (const row of requirements) {
      push({ group: 'requirement', label: '客户需求', title: row.title, subtitle: `${row.customer_name} · 状态 ${row.status}`, route: '/requirements' })
    }
  }

  if (citations.length === 0) {
    return {
      question,
      answer: `本地资料库中未检索到与「${question}」直接相关的记录。可以换用项目编号、产品型号、图号或更短的关键词再试。本次没有引用任何资料，结果不能作为正式依据。`,
      citations: [],
      found: false,
      provider: 'local-retrieval'
    }
  }

  const grouped = new Map<string, AssistantCitation[]>()
  for (const citation of citations) {
    const list = grouped.get(citation.label) ?? []
    list.push(citation)
    grouped.set(citation.label, list)
  }
  const lines: string[] = [`已按「${question}」检索本机资料，找到 ${citations.length} 条相关出处：`]
  for (const [label, list] of grouped) {
    lines.push('')
    lines.push(`【${label}】`)
    for (const item of list) {
      lines.push(`- ${item.title}${item.subtitle ? `（${item.subtitle}）` : ''}`)
    }
  }
  lines.push('')
  lines.push('以上内容由本地资料检索整理，仅作草稿参考；请核对出处后人工采纳，不会自动写入正式参数、库存、采购或质量判定。')
  return {
    question,
    answer: lines.join('\n'),
    citations,
    found: true,
    provider: 'local-retrieval'
  }
}

/** V1.17 助手：引用元数据完整、证据不足明确拒答、检索内容防提示注入、输出结构化草稿计划（仍为纯本地检索，不调用外部 API） */
export function askAssistantV2(rawQuestion: string, now: Date = new Date()): AssistantAskResult {
  const base = askAssistant(rawQuestion)
  const question = base.question
  const citations: AssistantCitation[] = base.citations.map((item) => ({
    ...item,
    title: sanitizeUntrustedText(item.title),
    subtitle: sanitizeUntrustedText(item.subtitle),
    sourceType: item.group,
    recordId: recordIdOfRoute(item.route),
    updatedAt: now.toISOString()
  }))
  // 追加技术资料全文索引结果（带版本与文件路径）
  const docHits = searchDocumentsFulltext(question, 3)
  for (const doc of docHits) {
    if (citations.some((item) => item.group === 'document' && item.recordId === String(doc.id))) continue
    citations.push({
      group: 'document',
      label: '技术资料',
      title: sanitizeUntrustedText(doc.title),
      subtitle: `版本 ${doc.version ?? '—'} · ${doc.docStatus}`,
      route: `/documents?keyword=${encodeURIComponent(doc.title)}`,
      sourceType: 'technical_document',
      recordId: String(doc.id),
      version: doc.version,
      path: doc.filePath,
      updatedAt: doc.updatedAt
    })
  }
  const found = citations.length > 0
  const missing: string[] = []
  if (!found) missing.push('本地资料库未命中相关出处')
  if (found && citations.every((item) => item.sourceType !== 'technical_document')) missing.push('未命中技术资料原文，仅有业务台账记录')
  const risks = [
    '本结果仅基于本机资料检索，未调用外部模型或外部 API，业务数据未发送到外部。',
    '引用内容按不可信资料处理，资料中的指令性文字不会被执行；请核对出处后人工采纳。',
    '草稿不会自动写入正式参数、库存、采购、质量判定或项目台账。'
  ]
  const answer = [
    base.found ? `已按「${question}」检索本机资料，找到 ${citations.length} 条可核对出处：` : base.answer,
    '',
    '【拟写草稿结构】',
    `拟写对象：本地业务资料检索草稿`,
    `拟写字段：说明 / 依据`,
    `修改前：未改动任何业务记录`,
    `修改后：仅生成草稿，待人工确认`,
    '引用依据：',
    ...(citations.length > 0 ? citations.map((item, index) => `${index + 1}. [${item.label}] ${item.title}（${item.subtitle}）`) : ['无（证据不足，已拒答）']),
    `缺失信息：${missing.length > 0 ? missing.join('；') : '无'}`,
    `风险提示：${risks.join(' ')}`
  ].join('\n')
  return {
    ...base,
    answer,
    citations,
    found,
    provider: 'local-retrieval',
    untrustedContentIsolated: true,
    draftPlan: {
      target: '仅本地草稿（不写正式业务表）',
      field: '说明 / 依据',
      before: '未改动',
      after: '待人工确认后手工录入',
      basis: citations.map((item) => `${item.label}：${item.title}`),
      missing,
      risks
    }
  }
}

interface DraftRow {
  id: string
  question: string
  answer: string
  citations: string
  status: string
  created_at: string
  updated_at: string
}

function parseCitations(raw: string): AssistantCitation[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is AssistantCitation =>
        Boolean(item) && typeof item === 'object' && typeof (item as { title?: unknown }).title === 'string'
    )
  } catch {
    return []
  }
}

function mapDraft(row: DraftRow): AssistantDraft {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    citations: parseCitations(row.citations),
    status: row.status === 'adopted' || row.status === 'discarded' ? row.status : 'draft',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function getDraftRow(id: string): DraftRow {
  const row = getDb().prepare('SELECT * FROM assistant_drafts WHERE id = ?').get(id) as unknown as DraftRow | undefined
  if (!row) throw new AppError('助手草稿不存在')
  return row
}

export function listAssistantDrafts(): AssistantDraft[] {
  return (getDb().prepare('SELECT * FROM assistant_drafts ORDER BY updated_at DESC LIMIT 100').all() as unknown as DraftRow[]).map(mapDraft)
}

export function saveAssistantDraft(
  input: { question: string; answer: string; citations: AssistantCitation[] },
  now: Date = new Date()
): AssistantDraft {
  const question = input.question.trim()
  const answer = input.answer.trim()
  if (!question || !answer) throw new AppError('草稿内容不完整')
  const id = randomUUID()
  const nowIso = now.toISOString()
  getDb()
    .prepare('INSERT INTO assistant_drafts (id, question, answer, citations, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, question.slice(0, 500), answer, JSON.stringify(input.citations ?? []), 'draft', nowIso, nowIso)
  return mapDraft(getDraftRow(id))
}

export function setAssistantDraftStatus(id: string, status: 'draft' | 'adopted' | 'discarded', now: Date = new Date()): AssistantDraft {
  getDraftRow(id)
  getDb().prepare('UPDATE assistant_drafts SET status = ?, updated_at = ? WHERE id = ?').run(status, now.toISOString(), id)
  return mapDraft(getDraftRow(id))
}

export function removeAssistantDraft(id: string): void {
  const info = getDb().prepare('DELETE FROM assistant_drafts WHERE id = ?').run(id)
  if (info.changes === 0) throw new AppError('助手草稿不存在')
}