import path from 'path'
import { getDb } from '@main/db'
import { extractDocumentWithAi } from '@features/purchase/main/aiExtract'
import { getAiEndpoint } from '@features/settings/main/aiSettings'
import type { AiEndpoint } from '@features/settings/main/aiClient'
import { toErrorMessage } from '@main/utils/result'
import { readDocumentText } from '@features/recognition/main/documentReader'
import type { ReadDocumentResult } from '@features/recognition/main/documentReader'
import { readOrderConfigMeta } from '@features/purchase/main/materialExcel'
import {
  compactOcrText,
  correctCustomerName,
  extractContractFields,
  normalizeModel,
  normalizeText
} from '@features/recognition/main/fieldExtractor'
import type { Match } from '@features/recognition/main/fieldExtractor'
import type { AnalysisCandidate, AnalysisFileResult, AnalysisProgress } from '@shared/types'
import { inferTowerGroups, type TowerGroup, type TowerKind } from '@shared/towerGroups'

/** 一次拖一整个文件夹时，在线调用只做前几份，避免一份 60 秒把整批拖成几十分钟 */
const AI_MAX_FILES = 6

/** 已入库的型号是金标准：合同里出现这些串，直接认它们 */
function loadKnownModels(): string[] {
  try {
    const rows = getDb()
      .prepare(
        `SELECT DISTINCT model AS m FROM purchase_orders WHERE model <> ''
         UNION SELECT DISTINCT m.tower_model FROM materials m
           LEFT JOIN material_cards c ON c.id = m.card_id
           WHERE m.tower_model <> '' AND (c.id IS NULL OR c.deleted_at IS NULL)`
      )
      .all() as { m: string }[]
    return rows.map((row) => row.m).filter(Boolean)
  } catch {
    return []
  }
}

/** 老客户名用来纠 OCR 错字：上海兆力申炉 → 上海兆力电炉 */
function loadKnownCustomers(): string[] {
  try {
    const rows = getDb()
      .prepare(
        `SELECT DISTINCT customer AS c FROM projects WHERE customer IS NOT NULL AND customer <> '' AND deleted_at IS NULL`
      )
      .all() as { c: string }[]
    return rows.map((row) => row.c).filter(Boolean)
  } catch {
    return []
  }
}

interface FileAnalysis {
  result: AnalysisFileResult
  models: Match[]
  qtys: Match[]
  /** 配置表里按组件带出的备注 */
  groupNotes: Record<string, string>
}

async function analyzeFile(
  file: string,
  known: string[],
  knownCustomers: string[],
  aiEndpoint: AiEndpoint | null,
  onStage?: (fraction: number, label: string) => void
): Promise<FileAnalysis> {
  const ext = path.extname(file).toLowerCase()
  const warnings: string[] = []
  onStage?.(0.06, '正在读取文件')
  let read: ReadDocumentResult = {
    text: '',
    source: 'none',
    pages: 0,
    ocrPages: 0,
    truncated: false,
    warnings: []
  }
  try {
    read = await readDocumentText(file, { knownModels: known, allowOcr: true })
  } catch (error) {
    warnings.push(`读取失败：${error instanceof Error ? error.message : String(error)}`)
  }
  warnings.push(...read.warnings)
  onStage?.(0.36, read.source === 'ocr' ? '扫描件文字识别完成' : '文字读取完成')
  const text = read.text
  const textSource = read.source
  const ocrPages = read.ocrPages
  const truncated = read.truncated
  if (!text.trim()) warnings.push('文件里没读到文字，请手动填')

  const normalized = textSource === 'ocr' ? compactOcrText(normalizeText(text)) : normalizeText(text)
  const fields = extractContractFields(normalized, known, knownCustomers)
  onStage?.(0.58, '正在核对型号和台数')
  let groupNotes: Record<string, string> = {}
  let headerQty: number | null = null
  if (ext === '.xlsx' || ext === '.xlsm') {
    onStage?.(0.62, '正在提取组件备注')
    try {
      const meta = await readOrderConfigMeta(file)
      groupNotes = meta.groupNotes
      headerQty = meta.towerQty
    } catch {
      // 备注/台数读不出来不影响主流程，订单里仍可手工填
    }
  }
  // 配置表抬头写了「数量：2台」时，这是最明确的台数；规格里的 915、1160 等数字不再当候选
  if (headerQty !== null && !fields.multiTower) {
    fields.towerQty = headerQty
    fields.towerQtySource = 'explicit'
    fields.qtys.splice(0, fields.qtys.length, {
      value: String(headerQty),
      score: 100,
      snippet: `数量：${headerQty} 台`
    })
  }
  const models = fields.models
  const qtys = fields.qtys
  const circulation = fields.circulation
  const customer = fields.customer
  const contractNo = fields.contractNo
  const towerList = fields.towerList
  const multiTower = fields.multiTower
  const singleQty: number | null = !multiTower
    ? fields.towerQtySource === 'explicit'
      ? (fields.towerQty ?? null)
      : qtys[0] && qtys[0].score >= 40
        ? Number(qtys[0].value)
        : (fields.towerQty ?? null)
    : null
  if (multiTower) {
    const detail = towerList.map((tower) => `${tower.model} ${tower.qty} 台`).join('、')
    warnings.push(`识别到 ${towerList.length} 个塔型：${detail}；请核对每型台数`)
  } else if (models[0]) {
    warnings.push(`型号识别：${models[0].value}（原文：${models[0].snippet}）`)
  }
  if (!multiTower && singleQty !== null) {
    const fromText = fields.towerQtySource === 'default' && qtys[0] && Number(qtys[0].value) === singleQty
    warnings.push(
      fields.towerQtySource === 'default' && !fromText
        ? '台数识别：按单台方案默认 1 台（文档没有明确写台数），请核对'
        : `台数识别：${singleQty} 台（原文：${qtys[0]?.snippet ?? '选型句'}）`
    )
  }
  if (customer) warnings.push(`甲方单位识别：${customer.value}（原文：${customer.snippet}）`)
  if (contractNo) warnings.push(`合同号识别：${contractNo.value}（原文：${contractNo.snippet}）`)
  if (truncated) warnings.push('文件较长，识别只取了前面一部分；没识别到请手动翻到正文页')

  const towerOptions = [
    ...new Set([
      ...towerList.map((tower) => tower.model),
      ...models.filter((item) => item.score >= 60).map((item) => item.value)
    ])
  ]
  const result: AnalysisFileResult = {
    path: file,
    name: path.basename(file),
    ext,
    charCount: text.length,
    textSource,
    ocrPages: ocrPages > 0 ? ocrPages : undefined,
    model: multiTower ? (towerList[0]?.model ?? null) : (models[0]?.value ?? null),
    towerQty: multiTower ? null : singleQty,
    towers: multiTower ? towerList : undefined,
    customer: customer?.value ?? null,
    contractNo: contractNo?.value ?? null,
    circulation: circulation?.value ?? null,
    snippets: [],
    warnings,
    modelOptions: towerOptions.slice(0, 6),
    qtyOptions: multiTower ? [] : qtys.slice(0, 3).map((item) => Number(item.value)),
    towerGroups: fields.towerGroups.length > 0 ? fields.towerGroups : undefined
  }

  // 只有真的读到文字才值得发在线模型；扫描件先用本机 OCR 转成文字，原文件不出本机
  if (aiEndpoint && text.trim().length >= 20) {
    try {
      onStage?.(0.68, '正在联网校对')
      const online = await extractDocumentWithAi(aiEndpoint, {
        name: result.name,
        text,
        knownModels: known
      })
      onStage?.(0.86, '正在合并在线结果')
      result.online = online.insight
      // 在线模型能读懂甲方/需方字段，优先用它；它没给就保留本机规则认出的单位
      if (online.insight.customer?.trim()) {
        result.customer = correctCustomerName(online.insight.customer.trim(), knownCustomers)
      }
      const confidence = online.insight.confidence
      const onlineTowers = (online.towers ?? []).filter(
        (tower) => tower.model.trim() && Number.isFinite(tower.qty) && tower.qty > 0
      )
      if (!multiTower && onlineTowers.length >= 2) {
        result.towers = onlineTowers.map((tower) => ({
          model: normalizeModel(tower.model),
          qty: Math.round(tower.qty)
        }))
        result.model = result.towers[0]?.model ?? null
        result.towerQty = null
        result.qtyOptions = []
        result.towerGroups = inferTowerGroups(result.towers.map((tower) => tower.model))
        result.modelOptions = [
          ...new Set([...result.towers.map((tower) => tower.model), ...result.modelOptions])
        ].slice(0, 6)
        warnings.push(
          `在线识别到 ${result.towers.length} 个塔型：${result.towers.map((tower) => tower.model).join('、')}`
        )
      } else if (online.towerModel && !multiTower) {
        result.model = normalizeModel(online.towerModel)
        result.modelOptions = [result.model, ...online.modelOptions, ...result.modelOptions]
        if (!models.some((item) => normalizeModel(item.value) === normalizeModel(online.towerModel ?? ''))) {
          models.push({
            value: result.model,
            score: 85 + Math.round(confidence * 15),
            snippet: online.insight.summary || `在线识别：${result.model}`
          })
        }
      }
      if (online.towerQty !== null && !multiTower) {
        result.towerQty = online.towerQty
        result.qtyOptions = [online.towerQty, ...result.qtyOptions]
        if (!qtys.some((item) => Number(item.value) === online.towerQty)) {
          qtys.push({
            value: String(online.towerQty),
            score: 85 + Math.round(confidence * 15),
            snippet: online.insight.summary || `在线识别：${online.towerQty} 台`
          })
        }
      }
      if (online.circulation && !result.circulation) result.circulation = online.circulation
      result.modelOptions = [...new Set(result.modelOptions)].slice(0, 6)
      result.qtyOptions = [...new Set(result.qtyOptions)].slice(0, 5)
      warnings.push(`在线识别：${online.insight.docType}${online.insight.summary ? `，${online.insight.summary}` : ''}`)
    } catch (error) {
      warnings.push(`在线识别没成功：${toErrorMessage(error, '请检查设置页的接口和密钥')}；已保留本机识别结果`)
    }
  } else if (aiEndpoint) {
    warnings.push('在线识别跳过：这份文件没读到可用文字')
    onStage?.(0.72, '本机识别完成')
  } else {
    onStage?.(0.72, '本机识别完成')
  }

  const snippets: string[] = []
  for (const item of [models[0], qtys[0], circulation, customer, contractNo]) {
    if (item && !snippets.includes(item.snippet)) snippets.push(item.snippet)
  }
  result.snippets = snippets

  onStage?.(0.92, '正在整理识别结果')
  return { result, models, qtys, groupNotes }
}
/** 文件名带「合同/采购/销售」的，比「方案/图纸」更可信 */
function fileWeight(name: string): number {
  if (/合同|采购|销售|订单/.test(name)) return 30
  if (/方案|技术|图纸|报价/.test(name)) return 0
  return 10
}

export async function analyzeFiles(
  files: string[],
  options?: { online?: boolean; onProgress?: (progress: AnalysisProgress) => void }
): Promise<AnalysisCandidate> {
  const known = loadKnownModels()
  const knownCustomers = loadKnownCustomers()
  let aiEndpoint: AiEndpoint | null = null
  let onlineError: string | null = null
  if (options?.online) {
    try {
      aiEndpoint = getAiEndpoint()
      if (!aiEndpoint) onlineError = '联网识别还没配置好，已按本机规则识别；到设置页填接口、模型和密钥后可启用'
    } catch (error) {
      onlineError = `联网识别配置读取失败：${toErrorMessage(error)}；已按本机规则识别`
    }
  }
  const analyses: FileAnalysis[] = []
  let onlineAttempts = 0
  const total = Math.max(1, files.length)
  const report = (index: number, fraction: number, label: string, fileName: string): void => {
    options?.onProgress?.({
      percent: Math.min(99, Math.round(((index + Math.max(0, Math.min(1, fraction))) / total) * 100)),
      label,
      fileName,
      index: index + 1,
      total: files.length
    })
  }
  for (const [index, file] of files.entries()) {
    const useOnline = aiEndpoint && onlineAttempts < AI_MAX_FILES ? aiEndpoint : null
    if (useOnline) onlineAttempts += 1
    const name = path.basename(file)
    report(index, 0.02, `正在准备 ${index + 1}/${total}：${name}`, name)
    analyses.push(
      await analyzeFile(file, known, knownCustomers, useOnline, (fraction, label) =>
        report(index, fraction, label, name)
      )
    )
  }
  options?.onProgress?.({ percent: 100, label: '识别完成', index: files.length, total: files.length })

  const modelScores = new Map<string, number>()
  const modelCandidates: { value: string; score: number; file: string }[] = []
  for (const analysis of analyses) {
    const weight = fileWeight(analysis.result.name)
    analysis.models.forEach((item, index) => {
      const score = item.score + weight + (index === 0 ? 5 : 0)
      modelCandidates.push({ value: item.value, score, file: analysis.result.name })
      modelScores.set(item.value, Math.max(modelScores.get(item.value) ?? 0, score))
    })
  }
  const bestModel = modelCandidates.reduce<{ value: string; score: number; file: string } | null>(
    (best, item) => (!best || item.score > best.score ? item : best),
    null
  )

  const qtyScores = new Map<number, number>()
  const qtyCandidates: { value: number; score: number }[] = []
  for (const analysis of analyses) {
    const weight = fileWeight(analysis.result.name)
    analysis.qtys.forEach((item, index) => {
      const value = Number(item.value)
      const score =
        item.score + weight + (index === 0 ? 5 : 0) + (bestModel && analysis.result.name === bestModel.file ? 15 : 0)
      qtyCandidates.push({ value, score })
      qtyScores.set(value, Math.max(qtyScores.get(value) ?? 0, score))
    })
  }
  const bestQty = qtyCandidates.reduce<{ value: number; score: number } | null>(
    (best, item) => (!best || item.score > best.score ? item : best),
    null
  )

  const results = analyses.map((analysis) => analysis.result)
  const groupNotes: Record<string, string> = {}
  for (const analysis of analyses) Object.assign(groupNotes, analysis.groupNotes)
  const towerMap = new Map<string, { model: string; qty: number }>()
  for (const item of results) {
    for (const tower of item.towers ?? []) {
      if (!towerMap.has(tower.model)) towerMap.set(tower.model, tower)
    }
  }
  const towers = towerMap.size >= 2 ? [...towerMap.values()] : undefined
  const groupModelMap = new Map<TowerKind, string[]>()
  for (const item of results) {
    for (const group of item.towerGroups ?? []) {
      const models = groupModelMap.get(group.kind) ?? []
      for (const model of group.models) {
        if (!models.includes(model)) models.push(model)
      }
      groupModelMap.set(group.kind, models)
    }
  }
  const towerGroups: TowerGroup[] | undefined =
    groupModelMap.size > 0
      ? (['closed', 'open', 'other'] as TowerKind[])
          .filter((kind) => (groupModelMap.get(kind) ?? []).length > 0)
          .map((kind) => ({
            kind,
            label: kind === 'closed' ? '闭式塔' : kind === 'open' ? '开式塔' : '其他塔型',
            models: groupModelMap.get(kind) ?? []
          }))
      : undefined
  const onlineFiles = results.filter((item) => item.online).length
  const notes: string[] = []
  if (Object.keys(groupNotes).length > 0) {
    notes.push(`已从配置表带出 ${Object.keys(groupNotes).length} 个组件备注，可在确认窗逐项核对`)
  }
  if (onlineError) notes.push(onlineError)
  else if (onlineFiles > 0) {
    notes.push(`已用在线模型识别 ${onlineFiles} 份文件：只发送本机抽出的文字，不上传原文件`)
  }
  if (aiEndpoint && files.length > AI_MAX_FILES) {
    notes.push(`这次拖了 ${files.length} 份文件，在线识别只处理前 ${AI_MAX_FILES} 份，其余按本机规则识别`)
  }
  if (!bestModel && !towers) notes.push('没识别出型号，需要手动填或把文件发我解析')
  if (towers) {
    notes.push(
      `识别到 ${towers.length} 个塔型：${towers.map((tower) => `${tower.model} ${tower.qty} 台`).join('、')}；请在确认窗核对每型台数`
    )
  }
  const withQty = results.filter((item) => item.towerQty !== null)
  const qtyDiff = withQty.length > 1 && new Set(withQty.map((item) => item.towerQty)).size > 1
  if (qtyDiff) {
    notes.push(
      `多份文件台数不一致：${withQty.map((item) => `${item.name} → ${item.towerQty} 台`).join('；')}，请按实际订单核对`
    )
  }
  if (!bestQty && !towers) notes.push('没识别出台数，默认按 1 台')
  const conflicts = towers ? [] : results.filter((item) => item.model && bestModel && item.model !== bestModel.value)
  if (conflicts.length > 0)
    notes.push(`多份文件型号不一致：${conflicts.map((item) => `${item.name} → ${item.model}`).join('；')}`)

  const modelOptions = [...modelScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4)
    .map(([value]) => value)
  const qtyOptions = [...qtyScores.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([value]) => value)

  const pickMostCommon = (read: (item: (typeof results)[number]) => string | null | undefined): string | null => {
    const counts = new Map<string, number>()
    for (const item of results) {
      const value = read(item)?.trim()
      if (!value) continue
      counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    let best: string | null = null
    let bestCount = 0
    for (const [value, count] of counts) {
      if (count > bestCount) {
        best = value
        bestCount = count
      }
    }
    return best
  }

  return {
    model: towers?.[0]?.model ?? bestModel?.value ?? null,
    towerQty: towers?.[0]?.qty ?? bestQty?.value ?? 1,
    towers: towers ?? [],
    towerGroups,
    circulation: results.find((item) => item.circulation)?.circulation ?? null,
    files: results,
    notes,
    modelOptions,
    qtyOptions,
    customer: pickMostCommon((item) => item.online?.customer) ?? pickMostCommon((item) => item.customer),
    projectName: pickMostCommon((item) => item.online?.projectName),
    contractNo: pickMostCommon((item) => item.online?.contractNo) ?? pickMostCommon((item) => item.contractNo),
    onlineFiles,
    groupNotes: Object.keys(groupNotes).length > 0 ? groupNotes : undefined
  }
}
