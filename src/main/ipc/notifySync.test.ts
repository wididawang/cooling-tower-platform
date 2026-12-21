import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { runNotifySyncAfterWrite } from './notifySyncPolicy'

const ROOT = process.cwd()
const IPC_FILES = [
  'src/features/business/main/ipc.ts',
  'src/features/inventory/main/ipc.ts',
  'src/features/purchase/main/ipc.ts',
  'src/features/workcenter/main/ipc.ts'
]

/** 显式标记 { syncNotification: true } 的写通道清单：增删通道时需同步审阅这张表 */
const EXPECTED_WRITE_CHANNELS = [
  'business:archive-restore',
  'business:archive-restore-equipment',
  'business:milestone-save',
  'business:milestone-remove',
  'business:milestone-generate-task',
  'business:deliverable-save',
  'business:deliverable-remove',
  'business:supplier-save',
  'business:supplier-remove',
  'business:quote-save',
  'business:quote-select',
  'business:quote-remove',
  'business:tracking-save',
  'business:tracking-receive',
  'business:tracking-remove',
  'business:tracking-from-order',
  'business:tracking-receive-to-inventory',
  'business:receipt-reverse',
  'business:prefs-save',
  'business:safety-set',
  'business:reservation-create',
  'business:reservation-status',
  'business:stocktake-create',
  'business:requirement-save',
  'business:requirement-status',
  'business:requirement-remove',
  'business:requirement-convert',
  'business:quality-save',
  'business:quality-status',
  'business:quality-remove',
  'business:equipment-save',
  'business:equipment-remove',
  'business:work-order-save',
  'business:work-order-status',
  'business:work-order-remove',
  'inventory:create',
  'inventory:update',
  'inventory:remove',
  'inventory:return-order',
  'inventory:import-apply',
  'inventory:cleanup-old-exports',
  'purchase:create',
  'purchase:remove',
  'purchase:setStatus',
  'purchase:updateMeta',
  'purchase:addItem',
  'purchase:updateItem',
  'purchase:removeItem',
  'purchase:moveItem',
  'purchase:moveItemTo',
  'purchase:saveGroupTemplate',
  'purchase:updateGroups',
  'purchase:removeGroup',
  'purchase:undoDelete',
  'purchase:redoDelete',
  'purchase:clearUndo',
  'purchase:restoreDeleted',
  'purchase:purgeDeleted',
  'purchase:purgeAllDeleted',
  'purchase:generateDraft',
  'purchase:generateTowerDraft',
  'purchase:createFromPreview',
  'purchase:createMultiFromPreview',
  'purchase:importCadForModel',
  'workcenter:task-create',
  'workcenter:task-update',
  'workcenter:task-set-status',
  'workcenter:task-snooze',
  'workcenter:task-remove',
  'workcenter:inbox-capture',
  'workcenter:inbox-convert',
  'workcenter:inbox-archive',
  'workcenter:inbox-restore',
  'workcenter:inbox-remove'
]

function loadChannelMap(): Map<string, string> {
  const source = fs.readFileSync(path.join(ROOT, 'src/shared/channels.ts'), 'utf8')
  const ast = ts.createSourceFile('channels.ts', source, ts.ScriptTarget.Latest, true)
  const map = new Map<string, string>()
  const unwrap = (node: ts.Expression): ts.Expression => {
    let current = node
    while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression
    return current
  }
  const walk = (node: ts.Expression, prefix: string[]): void => {
    const target = unwrap(node)
    if (!ts.isObjectLiteralExpression(target)) return
    for (const prop of target.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : ''
      if (!key) continue
      const full = [...prefix, key]
      const init = unwrap(prop.initializer)
      if (ts.isStringLiteral(init)) map.set(full.join('.'), init.text)
      else walk(init, full)
    }
  }
  for (const stmt of ast.statements) {
    if (!ts.isVariableStatement(stmt)) continue
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === 'CHANNELS' && decl.initializer) walk(decl.initializer, [])
    }
  }
  return map
}

function collectFlaggedChannels(): { flagged: string[]; unflagged: string[] } {
  const channelMap = loadChannelMap()
  const flagged: string[] = []
  const unflagged: string[] = []
  for (const rel of IPC_FILES) {
    const source = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    const ast = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'handle') {
        const arg0 = node.arguments[0]
        const channel = arg0 && ts.isPropertyAccessExpression(arg0) ? (channelMap.get(arg0.getText(ast).split('.').slice(1).join('.')) ?? arg0.getText(ast)) : '(未知)'
        const hasFlag = node.arguments.some((arg) => ts.isObjectLiteralExpression(arg) && arg.getText(ast).includes('syncNotification: true'))
        if (hasFlag) flagged.push(channel)
        else unflagged.push(channel)
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
  }
  return { flagged: flagged.sort(), unflagged }
}

describe('V1.12 O9 通知同步显式标记', () => {
  it('只有显式传 { syncNotification: true } 的 handle 成功后才会触发通知同步', () => {
    const schedule = vi.fn()
    runNotifySyncAfterWrite({ syncNotification: true }, schedule)
    expect(schedule).toHaveBeenCalledTimes(1)
    runNotifySyncAfterWrite(undefined, schedule)
    runNotifySyncAfterWrite({}, schedule)
    runNotifySyncAfterWrite({ syncNotification: false }, schedule)
    expect(schedule).toHaveBeenCalledTimes(1)
  })

  it('写通道显式标记与预期清单一致，新增/漏标都会失败', () => {
    const { flagged, unflagged } = collectFlaggedChannels()
    expect(flagged).toEqual([...EXPECTED_WRITE_CHANNELS].sort())
    expect(unflagged.length).toBeGreaterThan(0)
  })

  it('查询/导出/弹窗通道不触发通知同步', () => {
    const { flagged, unflagged } = collectFlaggedChannels()
    const reads = [
      'inventory:list',
      'inventory:movements',
      'purchase:list',
      'purchase:detail',
      'purchase:checkDraft',
      'purchase:previewDraft',
      'purchase:exportXlsx',
      'purchase:cadCandidates',
      'workcenter:overview',
      'workcenter:tasks',
      'workcenter:task-detail',
      'workcenter:task-events',
      'workcenter:calendar',
      'business:work-order-events',
      'business:quality-events',
      'business:report-summary',
      'business:report-detail',
      'business:quality-export-excel',
      'business:quality-print',
      'business:after-sales-export-excel',
      'business:after-sales-print',
      'business:after-sales-stats',
      'business:event-action-stats',
      'business:archive-list',
      'business:archive-page',
      'business:inbox-pick-files',
      'business:inbox-attachments'
    ]
    for (const channel of reads) {
      expect(flagged, `查询通道不应标记：${channel}`).not.toContain(channel)
      expect(unflagged, `通道应已注册：${channel}`).toContain(channel)
    }
  })

  it('V1.13 N5 归档恢复（单条与设备批量）成功后触发通知同步，归档查询不触发', () => {
    const { flagged, unflagged } = collectFlaggedChannels()
    expect(flagged).toContain('business:archive-restore')
    expect(flagged).toContain('business:archive-restore-equipment')
    expect(unflagged).toContain('business:archive-list')
    expect(unflagged).toContain('business:archive-page')
  })

  it('排除前缀（通知、型号、助手、收藏、最近）即使有写操作也不标记，保持原触发范围', () => {
    const { flagged } = collectFlaggedChannels()
    const excludedPrefixes = [
      'business:notification',
      'business:models-',
      'business:assistant-',
      'business:favorites-',
      'business:recent-'
    ]
    const violations = flagged.filter((channel) => excludedPrefixes.some((prefix) => channel.startsWith(prefix)))
    expect(violations).toEqual([])
  })
})