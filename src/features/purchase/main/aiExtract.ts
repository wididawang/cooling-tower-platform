import type { AiDocumentInsight } from '@shared/types'
import { chat, parseJsonObject, type AiEndpoint } from '@features/settings/main/aiClient'

const MAX_AI_TEXT = 30000

export interface AiDocumentExtraction {
  insight: AiDocumentInsight
  towerModel: string | null
  towerQty: number | null
  towers: { model: string; qty: number }[]
  circulation: string | null
  modelOptions: string[]
}

const SYSTEM_PROMPT = `你是冷却塔行业的合同与技术方案信息抽取器。请从用户给的文档文字中提取采购建单需要的信息，只输出一个 JSON 对象，不要解释、不要 Markdown。

要求：
1. 只依据原文，找不到就填 null 或空数组，绝对不要猜测。
2. towers 是方案/合同里的全部冷却塔型号及各自台数；一个方案有两台不同型号时必须拆成两项，不能只填一个 towerModel。型号优先匹配“已知型号”列表；原文型号写法不完整时，把原文写法原样给出。
3. towerQty 是冷却塔总台数，不是水泵、风机、电机、阀门数量，也不是板件张数。
4. circulation 是循环水量，保留数字和单位（例如 500 m3/h）。
5. summary 用一句中文概括这份文件是什么、涉及谁、要买什么。
6. keyTerms 最多 5 条，优先合同金额/付款方式/交期/供货范围/质保/验收。
7. risks 最多 3 条，只写原文里明确存在的缺项、矛盾或需要人工确认的地方；没有就给空数组。
8. confidence 是 0 到 1 的小数，表示型号和台数的把握。

JSON 结构：
{
  "docType": "合同|技术方案|报价|招标文件|其他",
  "projectName": "项目名称或 null",
  "customer": "客户/需方名称或 null",
  "contractNo": "合同编号或 null",
  "towers": [{"model": "冷却塔型号", "qty": 1}],
  "towerModel": "只有单塔型时填，否则 null",
  "modelOptions": ["其他可能型号"],
  "towerQty": 整数或 null,
  "circulation": "循环水量或 null",
  "summary": "一句话概括",
  "keyTerms": ["关键条款"],
  "risks": ["风险提示"],
  "confidence": 0.0
}`

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text === 'null' || text === '无' || text === '未提及') return null
  return text.slice(0, 300)
}

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, max)
    .map((item) => item.slice(0, 200))
}

function cleanModel(value: unknown): string | null {
  const raw = textOrNull(value)
  if (!raw) return null
  const model = raw
    .replace(/\s+/g, '')
    .replace(/[－—–]/g, '-')
    .replace(/-{2,}/g, '-')
    .toUpperCase()
  if (!/[A-Z]/.test(model) || !/\d/.test(model) || model.length < 3) return null
  return model.slice(0, 60)
}

function cleanQty(value: unknown): number | null {
  const qty = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/[^\d]/g, '')) : NaN
  if (!Number.isInteger(qty) || qty < 1 || qty > 1000) return null
  return qty
}

function cleanTowers(value: unknown): { model: string; qty: number }[] {
  if (!Array.isArray(value)) return []
  const result: { model: string; qty: number }[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const row = item as { model?: unknown; qty?: unknown; towerQty?: unknown }
    const model = cleanModel(row.model)
    const qty = cleanQty(row.qty ?? row.towerQty) ?? 1
    if (!model) continue
    if (!result.some((tower) => tower.model === model)) result.push({ model, qty })
  }
  return result.slice(0, 6)
}

export async function extractDocumentWithAi(
  endpoint: AiEndpoint,
  input: { name: string; text: string; knownModels: string[] }
): Promise<AiDocumentExtraction> {
  const raw = input.text
  const text =
    raw.length <= MAX_AI_TEXT ? raw : `${raw.slice(0, MAX_AI_TEXT - 8000)}\n……（中间省略）……\n${raw.slice(-8000)}`
  const known = input.knownModels.slice(0, 40)
  const user = [
    `文件名：${input.name}`,
    known.length > 0 ? `已知型号（优先从中匹配）：${known.join('、')}` : '已知型号：无',
    '文档文字：',
    text
  ].join('\n')

  const content = await chat(
    endpoint,
    [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: user }
    ],
    1600
  )
  const json = parseJsonObject(content)
  const confidence = typeof json.confidence === 'number' ? Math.min(1, Math.max(0, json.confidence)) : 0.5
  const towerModel = cleanModel(json.towerModel)
  const towerQty = cleanQty(json.towerQty)
  const modelOptions = stringList(json.modelOptions, 4)
    .map((item) => cleanModel(item))
    .filter((item): item is string => item !== null)
  const towers = cleanTowers(json.towers)
  if (towers.length === 0 && towerModel) towers.push({ model: towerModel, qty: towerQty ?? 1 })
  const insight: AiDocumentInsight = {
    docType: textOrNull(json.docType) ?? '其他',
    projectName: textOrNull(json.projectName),
    customer: textOrNull(json.customer),
    contractNo: textOrNull(json.contractNo),
    summary: textOrNull(json.summary) ?? '',
    keyTerms: stringList(json.keyTerms, 5),
    risks: stringList(json.risks, 3),
    confidence
  }
  return {
    insight,
    towerModel,
    towerQty,
    towers,
    circulation: textOrNull(json.circulation),
    modelOptions
  }
}
