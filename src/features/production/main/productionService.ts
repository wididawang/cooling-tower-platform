import { BrowserWindow, dialog } from 'electron'
import { loadExcelJs } from '@main/utils/excelRuntime'
import { AppError } from '@main/utils/result'
import { addFilesFromPaths } from '@features/project/main/attachmentService'
import { getAssemblyRecord } from '@features/production/main/productionRepo'

export async function pickPartImportFile(): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options = {
    title: '选择板件清单 Excel',
    properties: ['openFile' as const],
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  }
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return picked.filePaths[0]
}

export async function pickExternalFile(kind: 'nc' | 'attachment' = 'nc'): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options =
    kind === 'nc'
      ? {
          title: '选择 NC / CAD 切割文件',
          properties: ['openFile' as const],
          filters: [
            { name: '切割文件', extensions: ['nc', 'tap', 'gcode', 'dxf', 'dwg', 'pdf', 'txt'] },
            { name: '全部文件', extensions: ['*'] }
          ]
        }
      : {
          title: '选择附件',
          properties: ['openFile' as const]
        }
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  return picked.filePaths[0]
}

export async function exportPartTemplate(): Promise<{ file: string | null; canceled?: boolean }> {
  const win = BrowserWindow.getFocusedWindow()
  const saveOptions = {
    title: '导出板件清单模板',
    defaultPath: `板件清单模板_${new Date().toISOString().slice(0, 10)}.xlsx`,
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  }
  const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions)
  if (picked.canceled || !picked.filePath) return { file: null, canceled: true }
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('板件清单')
  const headers = ['板件编码*', '名称*', '塔型/型号', '图号', '图纸版本', '图纸哈希', '材质', '厚度mm', '长度mm', '宽度mm', '数量*', '单位', '备注']
  sheet.addRow(headers)
  sheet.getRow(1).font = { bold: true }
  headers.forEach((_, index) => {
    sheet.getColumn(index + 1).width = index === 0 || index === 1 ? 20 : 14
  })
  const help = workbook.addWorksheet('填写说明')
  help.addRow(['填写说明'])
  help.addRow(['1. 带 * 的列必填：板件编码、名称、数量（数量必须大于 0）。'])
  help.addRow(['2. 板件编码在同一版本内不能重复；空行会被忽略。'])
  help.addRow(['3. 厚度/长度/宽度单位均为 mm，可留空；留空不会补 0。'])
  help.addRow(['4. 导入只读原 Excel，确认后写入草稿版本；已确认版本需先复制为新版本。'])
  help.addRow(['5. 塔型/型号可填写已有标准型号或历史写法，导入预览会显示匹配结果。'])
  await workbook.xlsx.writeFile(picked.filePath)
  return { file: picked.filePath }
}

/** 组装签核摘要 / 缺件与不合格清单，导出为 A4 可打印的 Excel 工作簿 */
export async function exportAssemblyExcel(recordId: string): Promise<{ file: string | null; canceled?: boolean }> {
  const record = getAssemblyRecord(recordId)
  const win = BrowserWindow.getFocusedWindow()
  const saveOptions = {
    title: '导出组装核对签核摘要',
    defaultPath: `组装核对_${record.batchNo ?? record.id.slice(0, 8)}.xlsx`,
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  }
  const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions)
  if (picked.canceled || !picked.filePath) return { file: null, canceled: true }
  const ExcelJS = loadExcelJs()
  const workbook = new ExcelJS.Workbook()
  const summary = workbook.addWorksheet('签核摘要')
  summary.addRow(['项目', `${record.projectCode ?? ''} ${record.projectName ?? ''}`.trim()])
  summary.addRow(['批次', record.batchNo ?? record.batchId])
  summary.addRow(['标题', record.title])
  summary.addRow(['状态', record.status === 'completed' ? '已签核' : record.status === 'waived' ? '已豁免' : '核对中'])
  summary.addRow(['责任人', record.owner ?? ''])
  summary.addRow(['签核人', record.signoffName ?? ''])
  summary.addRow(['签核时间', record.signoffAt ?? ''])
  summary.addRow(['豁免人 / 原因', record.waivedBy ? `${record.waivedBy}：${record.waiveReason ?? ''}` : ''])
  summary.addRow(['统计', `共 ${record.items.length} 项；待检查 ${record.pendingCount}；不合格 ${record.failedCount}；豁免检查项 ${record.waivedItemCount}`])
  summary.getColumn(1).width = 18
  summary.getColumn(2).width = 70
  summary.getColumn(1).font = { bold: true }

  const itemsSheet = workbook.addWorksheet('检查项明细')
  itemsSheet.addRow(['序号', '检查项', '必检', '结果', '原因/备注', '检查人', '检查时间', '照片/证据'])
  itemsSheet.getRow(1).font = { bold: true }
  record.items.forEach((item, index) => {
    const label = item.result === 'pass' ? '合格' : item.result === 'fail' ? '不合格' : item.result === 'waived' ? '豁免（不适用）' : '待检查'
    itemsSheet.addRow([index + 1, item.title, item.required ? '是' : '否', label, item.note ?? '', item.checkedBy ?? '', item.checkedAt ?? '', item.photoPath ?? ''])
  })
  ;[6, 26, 8, 14, 32, 12, 20, 32].forEach((width, idx) => { itemsSheet.getColumn(idx + 1).width = width })

  const issuesSheet = workbook.addWorksheet('缺件与异常清单')
  issuesSheet.addRow(['序号', '检查项', '结果', '原因/备注', '检查人', '照片/证据'])
  issuesSheet.getRow(1).font = { bold: true }
  record.items
    .filter((item) => item.result === 'fail' || item.result === 'waived' || item.result === 'pending')
    .forEach((item, index) => {
      const label = item.result === 'fail' ? '不合格/缺件损坏' : item.result === 'waived' ? '豁免' : '待检查'
      issuesSheet.addRow([index + 1, item.title, label, item.note ?? '', item.checkedBy ?? '', item.photoPath ?? ''])
    })
  ;[6, 26, 18, 40, 12, 32].forEach((width, idx) => { issuesSheet.getColumn(idx + 1).width = width })

  await workbook.xlsx.writeFile(picked.filePath)
  return { file: picked.filePath }
}

/** 组装证据照片：走现有项目附件归档流程，自动落到 06_组装记录 子目录，随备份一起备份 */
export async function pickAssemblyEvidence(projectId: string): Promise<{ relPath: string; fileName: string } | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options = {
    title: '选择组装照片或证据文件',
    properties: ['openFile' as const],
    filters: [
      { name: '图片/证据', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'pdf'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  }
  const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || picked.filePaths.length === 0) return null
  const added = await addFilesFromPaths(projectId, 'photo', [picked.filePaths[0]])
  const first = added[0]
  if (!first) throw new AppError('照片未能归档到项目资料目录')
  return { relPath: first.relPath, fileName: first.fileName }
}