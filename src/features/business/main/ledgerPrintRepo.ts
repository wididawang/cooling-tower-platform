import { app, BrowserWindow } from 'electron'
import { unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { listAllWorkOrderEvents, listEquipment, listQualityInspections, listWorkOrders } from '@features/business/main/closureRepo'
import { buildAfterSalesPrintHtml, buildQualityPrintHtml, formatLedgerTime } from '@shared/ledgerPrint'
import type { QualityFilterOptions, WorkOrderFilterOptions } from '@shared/ledgerFilter'
import { resolveAfterSalesScope, resolveQualityScope } from '@shared/ledgerScope'

export interface LedgerPrintResult {
  printed: boolean
  canceled?: boolean
  message?: string
}

/** 用隐藏窗口加载打印页并调起系统打印对话框；打完或取消后销毁窗口、删掉临时 HTML */
async function printHtml(html: string): Promise<LedgerPrintResult> {
  const tmpFile = join(app.getPath('temp'), `kerde-ledger-${process.pid}-${Date.now()}.html`)
  writeFileSync(tmpFile, html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadFile(tmpFile)
    return await new Promise<LedgerPrintResult>((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        if (success) {
          resolve({ printed: true })
          return
        }
        const reason = failureReason || ''
        resolve({ printed: false, canceled: /cancel/i.test(reason), message: reason })
      })
    })
  } finally {
    if (!win.isDestroyed()) win.destroy()
    try {
      unlinkSync(tmpFile)
    } catch {
      // 临时文件删不掉不影响打印结果
    }
  }
}

export async function printAfterSalesLedger(now: Date = new Date(), filter: WorkOrderFilterOptions = {}): Promise<LedgerPrintResult> {
  const scope = resolveAfterSalesScope(listEquipment(), listWorkOrders(), filter)
  const events = listAllWorkOrderEvents().map((event) => ({ entityId: event.workOrderId, action: event.action, createdAt: event.createdAt }))
  const html = buildAfterSalesPrintHtml({
    equipment: scope.equipment,
    orders: scope.orders,
    generatedAt: formatLedgerTime(now.toISOString()),
    filterNote: scope.filtered ? scope.filterNote : undefined,
    events
  })
  return printHtml(html)
}

export async function printQualityLedger(now: Date = new Date(), filter: QualityFilterOptions = {}): Promise<LedgerPrintResult> {
  const scope = resolveQualityScope(listQualityInspections(), filter)
  const html = buildQualityPrintHtml({
    records: scope.records,
    generatedAt: formatLedgerTime(now.toISOString()),
    filterNote: scope.filtered ? scope.filterNote : undefined
  })
  return printHtml(html)
}