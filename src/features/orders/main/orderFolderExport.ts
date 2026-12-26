import { mkdir, readdir, rename, rm, writeFile } from 'fs/promises'
import path from 'path'
import { buildCustomerOrderWorkbook } from '@features/orders/main/workbook'
import { getOrderDetail } from '@features/orders/main/orderService'
import type { OrderDetail, OrderFolderExportResult } from '@features/orders/types'
import { downloadLibraryFileVersionTo } from '@features/library/main/libraryService'
import { getLibraryStorageDir } from '@main/utils/paths'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/**
 * 订单文件夹生成器（订单自动化流水线）：
 * 输入已保存订单（快照），在输出根目录下生成不可变快照目录五件套：
 *   01-采购清单.xlsx / 02-计算过程.md / 03-CAD图纸/ / 04-异常与待确认.md / 05-订单快照.json
 * 目录名 <客户>-<塔型>-<N>台-<日期>-v<n>，重复生成版本递增、绝不覆盖旧版；
 * 先写临时目录，全部成功后改名落位，失败整目录回滚不留半成品。
 * 图纸按订单快照冻结清单复制（原件副本）；缺图/复制失败进异常清单，宁缺勿错。
 */

export interface OrderFolderExportDeps {
  /** 按订单冻结版本号把资料库图纸复制到目标路径（默认走受管存储版本校验导出）；测试可注入 */
  copyDrawing?: (fileId: string, versionNumber: number, targetPath: string) => Promise<void>
  /** 生成日期（YYYY-MM-DD），测试可注入 */
  today?: string
}

function safeName(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名'
}

function localDateText(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function renderCalculationMd(detail: OrderDetail): string {
  const lines: string[] = [
    `# 计算过程`,
    '',
    `- 客户：${detail.order.customerName}`,
    `- 塔型：${detail.model.modelCode}`,
    `- 台数：${detail.order.towerQty} 台`,
    `- 订单状态：${detail.order.status === 'confirmed' ? '已确认（正式导出）' : '草稿未确认：仅供核对，不可作为采购或对外交付依据'}`,
    '',
    '## 逐行计算（单台用量 × 台数 = 总量）',
    ''
  ]
  const stepsByRow = new Map(detail.calculation.final.steps.map((step) => [step.rowId, step]))
  for (const row of detail.calculation.final.rows) {
    const step = stepsByRow.get(row.rowId)
    const perTower = row.perTowerQty === null ? '留空' : String(row.perTowerQty)
    const total = row.qty === null ? '未计入（待确认）' : `${row.qty} ${row.unit}`
    lines.push(`- ${row.category} / ${row.spec || row.name}：单台 ${perTower} ${row.unit} × ${detail.order.towerQty} 台 = ${total}`)
    if (step) lines.push(`  - 公式：${step.formula}；来源：${step.detail}`)
    if (row.note) lines.push(`  - 备注：${row.note.replace(/\n/g, '；')}`)
    if (row.edited) lines.push(`  - 人工调整过数量`)
  }
  if (detail.calculation.final.totalsByUnit.length > 0) {
    lines.push('', '## 按单位合计', '')
    for (const total of detail.calculation.final.totalsByUnit) {
      lines.push(`- ${total.unit}：${total.qty}`)
    }
  }
  return `${lines.join('\n')}\n`
}

function renderIssuesMd(detail: OrderDetail, extraIssues: string[]): string {
  const lines: string[] = [
    `# 异常与待确认`,
    '',
    `- 客户：${detail.order.customerName}`,
    `- 塔型：${detail.model.modelCode} × ${detail.order.towerQty} 台`,
    `- 订单状态：${detail.order.status === 'confirmed' ? '已确认（正式导出）' : '草稿未确认：仅供核对，不可作为采购或对外交付依据'}`,
    ''
  ]
  const items: string[] = []
  for (const issue of detail.issues) {
    items.push(`[${issue.level === 'error' ? '错误' : '提醒'}] ${issue.message}`)
  }
  for (const row of detail.calculation.final.rows) {
    if (row.qty === null) {
      const reason = row.note ? `（备注：${row.note.replace(/\n/g, '；')}）` : ''
      items.push(`[待确认] ${row.category} / ${row.spec || row.name}：单台用量留空，未计入采购总量，需人工确认${reason}`)
    }
  }
  items.push(...extraIssues)
  if (items.length === 0) {
    lines.push('无异常。')
  } else {
    lines.push(...items.map((item) => `- ${item}`))
  }
  return `${lines.join('\n')}\n`
}

export async function exportOrderFolder(
  orderId: string,
  outputRoot: string,
  deps: OrderFolderExportDeps = {}
): Promise<OrderFolderExportResult> {
  const detail = getOrderDetail(orderId)
  const root = path.resolve(outputRoot)
  const dateText = deps.today ?? localDateText(new Date())
  // 草稿/已取消导出的标注必须随文件夹走，不能只靠界面提示
  const statusSuffix = detail.order.status === 'confirmed' ? '' : '-草稿未确认'
  const baseName = `${safeName(detail.order.customerName)}-${safeName(detail.model.modelCode)}-${detail.order.towerQty}台-${dateText}${statusSuffix}`

  await mkdir(root, { recursive: true })
  const existing = await readdir(root).catch(() => [] as string[])
  let version = 1
  const versionPattern = new RegExp(`^${baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-v(\\d+)$`)
  for (const name of existing) {
    const match = versionPattern.exec(name)
    if (match) version = Math.max(version, Number(match[1]) + 1)
  }
  const folderName = `${baseName}-v${version}`
  const folderPath = path.join(root, folderName)
  const staging = path.join(root, `.${folderName}.tmp-${Date.now()}`)

  const copyDrawing =
    deps.copyDrawing ??
    (async (fileId: string, versionNumber: number, targetPath: string): Promise<void> => {
      // 按订单冻结版本号取副本：资料库升版后旧订单仍导出冻结版，取不到进异常清单、不静默用新版
      await downloadLibraryFileVersionTo(fileId, versionNumber, targetPath, getLibraryStorageDir())
    })

  const extraIssues: string[] = []
  let drawingCount = 0
  try {
    await mkdir(path.join(staging, '03-CAD图纸'), { recursive: true })

    // 01 采购清单
    const workbook = await buildCustomerOrderWorkbook(detail)
    await workbook.xlsx.writeFile(path.join(staging, '01-采购清单.xlsx'))

    // 03 CAD 图纸（按快照冻结清单复制原件；同名加版本后缀防覆盖）
    const usedNames = new Set<string>()
    const drawingList: string[] = ['# 图纸清单', '']
    if (detail.libraryFiles.length === 0) {
      extraIssues.push('[待确认] 订单快照无图纸：资料库未匹配到该型号 CAD/工程图纸，03-CAD图纸 为空，需人工补图')
      drawingList.push('无图纸（见 04-异常与待确认.md）。')
    }
    for (const file of detail.libraryFiles) {
      let targetName = safeName(file.name)
      if (usedNames.has(targetName.toLowerCase())) {
        const dot = targetName.lastIndexOf('.')
        targetName =
          dot > 0
            ? `${targetName.slice(0, dot)}-v${file.versionNumber}${targetName.slice(dot)}`
            : `${targetName}-v${file.versionNumber}`
      }
      usedNames.add(targetName.toLowerCase())
      try {
        await copyDrawing(file.fileId, file.versionNumber, path.join(staging, '03-CAD图纸', targetName))
        drawingCount += 1
        drawingList.push(
          `- ${targetName}（版本 ${file.versionNumber}，来源目录：${file.folderPath || '资料库'}，fileId：${file.fileId}）`
        )
      } catch (error) {
        extraIssues.push(
          `[待确认] 图纸冻结版本 V${file.versionNumber} 复制失败：${file.name}（${error instanceof Error ? error.message : String(error)}），未用资料库当前版本替代，需人工补图`
        )
        drawingList.push(`- ${file.name}（冻结版本 V${file.versionNumber}）：复制失败，未包含在本订单文件夹内，未用资料库当前版本替代`)
      }
    }
    await writeFile(path.join(staging, '03-CAD图纸', '图纸清单.md'), `${drawingList.join('\n')}\n`, 'utf8')

    // 02 计算过程 / 04 异常 / 05 快照
    await writeFile(path.join(staging, '02-计算过程.md'), renderCalculationMd(detail), 'utf8')
    await writeFile(path.join(staging, '04-异常与待确认.md'), renderIssuesMd(detail, extraIssues), 'utf8')
    await writeFile(
      path.join(staging, '05-订单快照.json'),
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          folderVersion: version,
          order: detail.order,
          model: detail.model,
          rawMaterials: detail.rawMaterials,
          calculation: detail.calculation,
          libraryFiles: detail.libraryFiles,
          issues: detail.issues,
          extraIssues,
          snapshotId: detail.snapshotId,
          snapshotCreatedAt: detail.snapshotCreatedAt
        },
        null,
        2
      )}\n`,
      'utf8'
    )

    await rename(staging, folderPath)
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    logger.error(`生成订单文件夹失败：${folderPath}`, error)
    throw new AppError(`生成订单文件夹失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const issueCount =
    detail.issues.length +
    detail.calculation.final.rows.filter((row) => row.qty === null).length +
    extraIssues.length
  logger.info(`已生成订单文件夹：${folderPath}（图纸 ${drawingCount} 张，异常 ${issueCount} 条）`)
  return { folderPath, version, drawingCount, issueCount, extraIssues }
}
