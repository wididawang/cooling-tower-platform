import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  LibraryBomRow,
  LibraryProjectInput,
  LibraryProjectResult,
  LibraryTower
} from '@features/design/types'
import { AppError } from '@main/utils/result'

/**
 * 零件库 / 项目结构生成。
 *
 * 数据源：G:\lc\AI产出\闭式冷却塔零件装配库\_主数据\主数据-全塔.json
 * 做法：按台数建目录，每台放一份总装 .iam（引用仍指向库内零件），并出零件需求清单（单台用量 × 台数）。
 * 不复制零件、不改库内文件，库更新后重新生成即拿到新结构。
 */

export const LIBRARY_ROOT = 'G:\\lc\\AI产出\\闭式冷却塔零件装配库'
export const LIBRARY_MASTER = `${LIBRARY_ROOT}\\_主数据\\主数据-全塔.json`
export const DEFAULT_PROJECT_OUT = 'G:\\lc\\AI产出\\项目'

interface MasterItem {
  零件名称: string
  类型: string
  类别: string
  材料: string
  外形尺寸mm: string
  件号: string
  说明: string
  存货号: string
  单台数量: number
  单重kg: number | string
  体积cm3: number | string
  单台总重kg: number | string
  文件位置: string
  大小KB: number
}

interface MasterTower {
  tower: string
  top: string
  items: MasterItem[]
  单台总重kg?: number
}

interface MasterFile {
  generated: string
  source: string
  towers: MasterTower[]
}

function loadMaster(): MasterFile {
  try {
    if (!existsSync(LIBRARY_MASTER)) throw new Error('missing')
    return JSON.parse(readFileSync(LIBRARY_MASTER, 'utf-8')) as MasterFile
  } catch {
    throw new AppError(`读不到零件库主数据：${LIBRARY_MASTER}`)
  }
}

function numOf(value: number | string | undefined): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n !== 0 ? n : null
}

export function listLibraryTowers(): LibraryTower[] {
  const master = loadMaster()
  return master.towers
    .map((t) => {
      const parts = t.items.filter((i) => i.类型 === '零件 .ipt')
      const asms = t.items.filter((i) => i.类型 === '装配 .iam')
      return {
        tower: t.tower,
        top: t.top,
        parts: parts.length,
        assemblies: asms.length,
        itemCount: parts.reduce((sum, i) => sum + (i.单台数量 || 0), 0),
        weightKg: t.单台总重kg ?? null
      }
    })
    .sort((a, b) => a.tower.localeCompare(b.tower))
}

function csvCell(value: string | number | null): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function generateLibraryProject(input: LibraryProjectInput): LibraryProjectResult {
  const qty = Math.round(input.qty)
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) throw new AppError('台数要填 1–50 之间的整数')
  const master = loadMaster()
  const tower = master.towers.find((t) => t.tower === input.tower)
  if (!tower) throw new AppError(`零件库里没有这个塔型：${input.tower}`)

  const flatDir = join(LIBRARY_ROOT, tower.tower, '09_装配体')
  const topPath = join(flatDir, tower.top)
  if (!existsSync(topPath)) throw new AppError(`总装文件不在了：${topPath}`)

  const outDir = (input.outDir?.trim() || join(DEFAULT_PROJECT_OUT, `${tower.tower}×${qty}台`)).replace(
    /[\\/]+$/,
    ''
  )
  mkdirSync(outDir, { recursive: true })

  const logs: string[] = [`塔型 ${tower.tower} · ${qty} 台 → ${outDir}`]
  const units: string[] = []
  for (let i = 1; i <= qty; i += 1) {
    const unitDir = join(outDir, `${tower.tower}-${i}`)
    mkdirSync(unitDir, { recursive: true })
    const target = join(unitDir, tower.top)
    copyFileSync(topPath, target)
    units.push(unitDir)
    logs.push(`第 ${i} 台：${tower.top} → ${unitDir}`)
  }

  const rows: LibraryBomRow[] = tower.items
    .filter((i) => i.类型 === '零件 .ipt')
    .map((i) => {
      const unitWeight = numOf(i.单重kg)
      const unitVolume = numOf(i.体积cm3)
      return {
        name: i.零件名称,
        category: i.类别,
        material: i.材料,
        spec: i.外形尺寸mm,
        partNo: i.件号 || i.说明,
        unitQty: i.单台数量 || 0,
        unitWeightKg: unitWeight,
        unitVolumeCm3: unitVolume,
        totalQty: (i.单台数量 || 0) * qty,
        totalWeightKg: unitWeight === null ? null : Math.round(unitWeight * (i.单台数量 || 0) * qty * 1000) / 1000
      }
    })
    .sort((a, b) => b.totalQty - a.totalQty)

  const unitWeightKg = Math.round(
    rows.reduce((sum, r) => sum + (r.unitWeightKg ?? 0) * r.unitQty, 0) * 10
  ) / 10
  const totalWeightKg = Math.round(rows.reduce((sum, r) => sum + (r.totalWeightKg ?? 0), 0) * 10) / 10

  const header = ['序号', '零件名称', '类别', '材料', '外形尺寸mm', '件号/说明', '单件重量kg', '单件体积cm3', '单台数量', '台数', '合计数量', '合计重量kg']
  const csvLines = [header.join(',')]
  rows.forEach((r, index) => {
    csvLines.push(
      [
        index + 1,
        r.name,
        r.category,
        r.material,
        r.spec,
        r.partNo,
        r.unitWeightKg ?? '',
        r.unitVolumeCm3 ?? '',
        r.unitQty,
        qty,
        r.totalQty,
        r.totalWeightKg ?? ''
      ]
        .map((cell) => csvCell(cell))
        .join(',')
    )
  })
  csvLines.push(
    ['合计', '', '', '', '', '', unitWeightKg, '', '', qty, '', totalWeightKg].map((c) => csvCell(c)).join(',')
  )
  const bomPath = join(outDir, '零件需求清单.csv')
  writeFileSync(bomPath, `\uFEFF${csvLines.join('\r\n')}\r\n`, 'utf-8')

  const note = [
    `# ${tower.tower} × ${qty} 台 · 项目结构`,
    '',
    `生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `总装文件：${tower.top}（每台目录各一份，引用仍指向零件库）`,
    `单台零件件数：${rows.reduce((s, r) => s + r.unitQty, 0)}`,
    `单台重量：${unitWeightKg} kg`,
    `${qty} 台合计重量：${totalWeightKg} kg`,
    '',
    '## 目录',
    units.map((u) => `- ${u}`).join('\n'),
    '',
    '## 用',
    `1. 双击任意一台的 ${tower.top} 打开，零件自动从库里找到，不会弹定位文件。`,
    '2. 要按数量采购，直接看同目录「零件需求清单.csv」，合计数量已按台数乘好。',
    '3. 改了库里的零件，重新生成一次即可拿到新结构；已生成的项目目录是快照，不会自动跟着变。'
  ].join('\n')
  writeFileSync(join(outDir, '项目说明.md'), note, 'utf-8')

  logs.push(`清单：${bomPath}（${rows.length} 种零件 / 单台 ${rows.reduce((s, r) => s + r.unitQty, 0)} 件）`)
  logs.push(`重量：单台 ${unitWeightKg} kg，${qty} 台合计 ${totalWeightKg} kg`)

  return {
    outDir,
    units,
    topFile: tower.top,
    bomPath,
    rows: rows.slice(0, 60),
    unitWeightKg,
    totalWeightKg,
    qty,
    logs
  }
}

export function ensureOutDir(outDir: string): string {
  const dir = outDir.replace(/[\\/]+$/, '')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  if (!statSync(dir).isDirectory()) throw new AppError('输出路径不是文件夹')
  return dir
}
