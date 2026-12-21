#!/usr/bin/env node
/**
 * 型号体检：只读真实库的副本，输出 Markdown + JSON 报告。
 *
 * 用法：
 *   node scripts/model-audit.mjs
 *   node scripts/model-audit.mjs --db G:\path\app.db --out G:\path\报告目录
 */
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_DB = 'G:\\LC\\AI产出\\冷却塔平台数据库\\app.db'
const DEFAULT_OUT = 'G:\\LC\\AI产出\\冷却塔技术平台\\型号体检'
const TEMP_ROOT = 'D:\\_ai_temp'

function argValue(name, fallback) {
  const index = process.argv.indexOf(name)
  if (index < 0) return fallback
  return process.argv[index + 1] ?? fallback
}

const sourceDb = path.resolve(argValue('--db', DEFAULT_DB))
const outRoot = path.resolve(argValue('--out', DEFAULT_OUT))
const now = new Date()
const stamp = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, '0'),
  String(now.getDate()).padStart(2, '0'),
  '-',
  String(now.getHours()).padStart(2, '0'),
  String(now.getMinutes()).padStart(2, '0')
].join('')
const displayTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
  now.getDate()
).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

// 与 src/features/models/main/modelKey.ts 同一个正则，改一处要同步另一处。
function normalizeModelKey(model) {
  return String(model ?? '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
    .toUpperCase()
}

function roundMb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function cell(value) {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll('\n', ' ')
}

function digitsOf(key) {
  return key.replace(/[^0-9]/g, '')
}

function levenshtein(a, b) {
  const left = [...a]
  const right = [...b]
  if (left.length === 0) return right.length
  if (right.length === 0) return left.length
  let prev = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      current[j] = Math.min(current[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    prev = current
  }
  return prev[right.length]
}

function copyDatabaseToTemp() {
  if (!existsSync(sourceDb)) throw new Error(`找不到数据库：${sourceDb}`)
  const tempDir = path.join(TEMP_ROOT, `model-audit-${stamp}`)
  mkdirSync(tempDir, { recursive: true })
  const copyDb = path.join(tempDir, 'app.db')
  copyFileSync(sourceDb, copyDb)
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${sourceDb}${suffix}`
    if (existsSync(sidecar)) copyFileSync(sidecar, `${copyDb}${suffix}`)
  }
  return { tempDir, copyDb }
}

function main() {
  const sourceStat = statSync(sourceDb)
  const { tempDir, copyDb } = copyDatabaseToTemp()
  console.log(`已复制到 ${copyDb}，原始库只读，未修改`)

  const db = new DatabaseSync(copyDb, { readOnly: true })
  const integrity = db.prepare('PRAGMA integrity_check').get()
  const integrityText = String(Object.values(integrity ?? {})[0] ?? '')
  if (integrityText && integrityText !== 'ok') {
    throw new Error(`副本完整性检查失败：${integrityText}`)
  }

  const models = new Map()
  function add(raw, field) {
    const text = String(raw ?? '').trim()
    if (!text) return
    const key = normalizeModelKey(text)
    if (!key) return
    let entry = models.get(key)
    if (!entry) {
      entry = {
        key,
        aliases: new Map(),
        card: 0,
        material: 0,
        order: 0,
        item: 0,
        total: 0
      }
      models.set(key, entry)
    }
    let alias = entry.aliases.get(text)
    if (!alias) {
      alias = { text, card: 0, material: 0, order: 0, item: 0, total: 0 }
      entry.aliases.set(text, alias)
    }
    entry[field] += 1
    entry.total += 1
    alias[field] += 1
    alias.total += 1
  }

  const cardRows = db.prepare('SELECT tower_model AS model FROM material_cards WHERE deleted_at IS NULL').all()
  for (const row of cardRows) add(row.model, 'card')

  const materialRows = db
    .prepare(
      `SELECT m.tower_model AS model FROM materials m
       LEFT JOIN material_cards c ON c.id = m.card_id
       WHERE c.id IS NULL OR c.deleted_at IS NULL`
    )
    .all()
  for (const row of materialRows) add(row.model, 'material')

  const orderRows = db.prepare('SELECT model FROM purchase_orders WHERE deleted_at IS NULL').all()
  for (const row of orderRows) add(row.model, 'order')

  const itemRows = db
    .prepare(
      `SELECT tower_model AS model FROM purchase_items
       WHERE deleted_at IS NULL AND tower_model IS NOT NULL AND trim(tower_model) <> ''`
    )
    .all()
  for (const row of itemRows) add(row.model, 'item')

  const deletedOrders = db
    .prepare(
      `SELECT code, model, deleted_at FROM purchase_orders
       WHERE deleted_at IS NOT NULL ORDER BY created_at`
    )
    .all()
  const nullItemCount = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM purchase_items
           WHERE deleted_at IS NULL AND (tower_model IS NULL OR trim(tower_model) = '')`
        )
        .get() ?? { n: 0 }
    ).n
  )

  db.close()

  const entries = [...models.values()].sort(
    (left, right) => right.total - left.total || left.key.localeCompare(right.key)
  )
  const allAliases = [...models.values()].flatMap((entry) => [...entry.aliases.keys()])
  const singles = entries.filter((entry) => [...entry.aliases.values()].some((alias) => alias.total === 1))

  const pairs = []
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const left = entries[i]
      const right = entries[j]
      const signature = digitsOf(left.key)
      if (!signature || signature !== digitsOf(right.key)) continue
      const distance = levenshtein(left.key, right.key)
      const substring =
        (left.key.includes(right.key) || right.key.includes(left.key)) &&
        Math.abs(left.key.length - right.key.length) <= 2
      if (distance > 1 && !substring) continue
      const reason =
        distance <= 1 ? `编辑距离 ${distance}` : `子串包含，长度差 ${Math.abs(left.key.length - right.key.length)}`
      pairs.push({
        a: left.key,
        b: right.key,
        signature,
        reason,
        action: '待确认'
      })
      if (pairs.length >= 200) break
    }
    if (pairs.length >= 200) break
  }

  for (const entry of entries) {
    const aliases = [...entry.aliases.values()].sort(
      (left, right) => right.total - left.total || left.text.localeCompare(right.text)
    )
    entry.suggested = aliases[0]?.text ?? entry.key
    entry.aliasList = aliases
  }

  const overview = {
    sourceDb,
    copyDb,
    tempDir,
    sourceSize: sourceStat.size,
    sourceMtime: new Date(sourceStat.mtimeMs).toISOString(),
    rawCount: allAliases.length,
    modelCount: entries.length,
    singleCount: singles.reduce((sum, entry) => sum + entry.aliasList.filter((alias) => alias.total === 1).length, 0),
    pairCount: pairs.length,
    liveCards: cardRows.length,
    liveOrders: orderRows.length,
    liveItems: itemRows.length,
    nullItemCount,
    deletedOrders
  }

  mkdirSync(outRoot, { recursive: true })
  const baseName = `型号体检-${stamp}`
  const mdPath = path.join(outRoot, `${baseName}.md`)
  const jsonPath = path.join(outRoot, `${baseName}.json`)

  const lines = []
  lines.push(`# 型号体检 · ${displayTime}`)
  lines.push('')
  lines.push('## 一、概览')
  lines.push('')
  lines.push(
    `- 库文件：\`${sourceDb}\`（副本），${roundMb(sourceStat.size)}，修改时间 ${new Date(sourceStat.mtimeMs).toLocaleString('zh-CN')}`
  )
  lines.push(
    `- 原始写法：${overview.rawCount} 种；归一后型号：${overview.modelCount} 个；只出现一次的写法：${overview.singleCount} 种`
  )
  lines.push(`- 需要人工拍板：${overview.pairCount} 组（同一数字签名下多种写法，或编辑距离不超过 1）`)
  lines.push(
    `- 有效数据：卡 ${cardRows.length} 张；订单 ${orderRows.length} 张；明细 ${itemRows.length} 行；明细中 tower_model 为空 ${nullItemCount} 行`
  )
  lines.push('')
  lines.push('## 二、型号明细（按引用总数降序）')
  lines.push('')
  lines.push('| 归一键 | 建议规范名 | 写法（来源:条数） | 卡 | 物料行 | 订单 | 明细行 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const entry of entries) {
    const rawText = entry.aliasList
      .map((alias) => {
        const parts = []
        if (alias.card) parts.push(`卡${alias.card}`)
        if (alias.material) parts.push(`物料${alias.material}`)
        if (alias.order) parts.push(`订单${alias.order}`)
        if (alias.item) parts.push(`明细${alias.item}`)
        return `${alias.text}（${parts.join('，')}）`
      })
      .join('；')
    lines.push(
      `| ${cell(entry.key)} | ${cell(entry.suggested)} | ${cell(rawText)} | ${entry.card} | ${entry.material} | ${entry.order} | ${entry.item} |`
    )
  }
  lines.push('')
  lines.push('## 三、疑似同一型号（只给证据，不给结论）')
  lines.push('')
  lines.push('| 写法 A | 写法 B | 相同数字 | 差异 | 依据 | 建议动作 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const pair of pairs) {
    lines.push(
      `| ${cell(pair.a)} | ${cell(pair.b)} | ${cell(pair.signature)} | ${cell(
        `${pair.a} ↔ ${pair.b}`
      )} | ${cell(pair.reason)} | ${pair.action} |`
    )
  }
  if (pairs.length === 0) lines.push('| — | — | — | — | 没有命中疑似规则 | — |')
  lines.push('')
  lines.push('## 四、只出现一次的写法（可能是错字）')
  lines.push('')
  for (const entry of entries) {
    for (const alias of entry.aliasList.filter((item) => item.total === 1)) {
      lines.push(
        `- ${alias.text} → 归一键 ${entry.key}（${alias.card ? '卡' : ''}${alias.material ? '物料' : ''}${alias.order ? '订单' : ''}${alias.item ? '明细' : ''}各 1 条）`
      )
    }
  }
  if (overview.singleCount === 0) lines.push('- 没有只出现一次的写法。')
  lines.push('')
  lines.push('## 五、怎么拍板（操作说明，不是自动执行）')
  lines.push('')
  lines.push('1. 确认是同一个型号 → 用 mergeModels 合并（下一期接界面）')
  lines.push('2. 确认是不同型号 → 各自保留，在 note 里写清区别')
  lines.push('3. 无法判断 → 保留，报告留档，不要硬合')
  lines.push('')
  lines.push('## 六、附：已软删除订单（未计入上表）')
  lines.push('')
  if (deletedOrders.length === 0) {
    lines.push('- 没有已软删除的订单。')
  } else {
    lines.push('| 订单号 | 型号写法 | 删除时间 |')
    lines.push('| --- | --- | --- |')
    for (const order of deletedOrders) {
      lines.push(`| ${cell(order.code)} | ${cell(order.model)} | ${cell(order.deleted_at)} |`)
    }
  }

  const report = {
    generatedAt: now.toISOString(),
    overview,
    models: entries.map((entry) => ({
      key: entry.key,
      suggestedCode: entry.suggested,
      card: entry.card,
      material: entry.material,
      order: entry.order,
      item: entry.item,
      total: entry.total,
      aliases: entry.aliasList.map((alias) => ({
        alias: alias.text,
        card: alias.card,
        material: alias.material,
        order: alias.order,
        item: alias.item,
        total: alias.total
      }))
    })),
    suspiciousPairs: pairs,
    singles: entries.flatMap((entry) =>
      entry.aliasList.filter((alias) => alias.total === 1).map((alias) => ({ alias: alias.text, key: entry.key }))
    )
  }

  writeFileSync(mdPath, `${lines.join('\n')}\n`, 'utf8')
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

  console.log('型号体检完成')
  console.log(`- 原始写法：${overview.rawCount} 种；归一后型号：${overview.modelCount} 个`)
  console.log(`- 只出现一次：${overview.singleCount} 种；疑似对：${overview.pairCount} 组`)
  console.log(`- 报告：${mdPath}`)
  console.log(`- JSON：${jsonPath}`)
}

main()
