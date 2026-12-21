import path from 'path'
import os from 'os'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({
  db: null as unknown,
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() }
}))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))
vi.mock('electron', () => ({
  dialog: holder.dialog,
  BrowserWindow: { getFocusedWindow: () => null },
  shell: { openPath: vi.fn() },
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() }
}))

import * as repo from './productionRepo'
import { exportAssemblyExcel, exportPartTemplate } from './productionService'
import type { PartImportPreviewRow } from '@features/production/types'

let dir: string
let db: ShimDb
const P1 = 'p-test-1'
const P2 = 'p-test-2'
const now = '2026-12-19T08:00:00.000Z'

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'kelde-production-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
  holder.dialog.showSaveDialog.mockReset()
  holder.dialog.showOpenDialog.mockReset()
  const insert = db.prepare(
    'INSERT INTO projects (id, code, name, status, root_dir, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
  insert.run(P1, 'T-2612-01', '测试项目一', '设计中', path.join(dir, 'p1'), now, now)
  insert.run(P2, 'T-2612-02', '测试项目二', '设计中', path.join(dir, 'p2'), now, now)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function draft(projectId = P1, revisionNo = 'R1') {
  return repo.saveRevision({ projectId, revisionNo, drawingNo: 'T-001', drawingVersion: 'A' })
}

function addPart(revisionId: string, overrides: Partial<Parameters<typeof repo.savePartItem>[0]> = {}) {
  return repo.savePartItem({
    revisionId,
    partCode: `P-${Math.random().toString(36).slice(2, 7)}`,
    name: '侧板',
    material: 'Q235B',
    thicknessMm: 4,
    lengthMm: 1000,
    widthMm: 500,
    qty: 2,
    unit: '件',
    ...overrides
  })
}

function confirmedRevision(projectId = P1) {
  const rev = draft(projectId)
  addPart(rev.id, { partCode: 'P-001', name: '侧板', qty: 2 })
  addPart(rev.id, { partCode: 'P-002', name: '底板', qty: 1 })
  return repo.confirmRevision(rev.id, '张工')
}

async function makeImportFile(rows: (string | number)[][], headers?: string[]): Promise<string> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('板件清单')
  sheet.addRow(headers ?? ['板件编码*', '名称*', '塔型/型号', '图号', '图纸版本', '材质', '厚度mm', '长度mm', '宽度mm', '数量*', '单位', '备注'])
  rows.forEach((row) => sheet.addRow(row))
  const file = path.join(dir, `import-${Date.now()}-${Math.random().toString(36).slice(2)}.xlsx`)
  await workbook.xlsx.writeFile(file)
  return file
}

function previewRow(overrides: Partial<PartImportPreviewRow> = {}): PartImportPreviewRow {
  return {
    rowNumber: 2,
    partCode: 'IMP-1',
    name: '导入侧板',
    towerModel: null,
    modelId: null,
    drawingNo: 'D-1',
    drawingVersion: 'A',
    drawingHash: null,
    material: 'Q235B',
    thicknessMm: 4,
    lengthMm: 1000,
    widthMm: 500,
    qty: 3,
    unit: '件',
    note: null,
    ...overrides
  }
}

describe('板件版本与明细 CRUD', () => {
  it('1 新建草稿版本并记录版本字段', () => {
    const rev = draft()
    expect(rev.status).toBe('draft')
    expect(rev.revisionNo).toBe('R1')
    expect(rev.drawingNo).toBe('T-001')
    expect(rev.sourceType).toBe('manual')
  })

  it('2 同项目版本号重复会被拒绝', () => {
    draft()
    expect(() => draft()).toThrow(/已存在/)
  })

  it('3 不同项目可使用相同版本号', () => {
    const a = draft(P1, 'R1')
    const b = draft(P2, 'R1')
    expect(a.id).not.toBe(b.id)
  })

  it('4 草稿版本可以修改元数据', () => {
    const rev = draft()
    const updated = repo.saveRevision({ id: rev.id, projectId: P1, revisionNo: 'R1', drawingNo: 'T-002', drawingVersion: 'B', note: '改版' })
    expect(updated.drawingNo).toBe('T-002')
    expect(updated.drawingVersion).toBe('B')
  })

  it('5 新增板件并计算合计数量', () => {
    const rev = draft()
    addPart(rev.id, { partCode: 'P-001', qty: 2 })
    addPart(rev.id, { partCode: 'P-002', qty: 3 })
    const list = repo.listRevisions(P1)
    expect(list[0].itemCount).toBe(2)
    expect(list[0].totalQty).toBe(5)
  })

  it('6 同版本板件编码重复被拒绝', () => {
    const rev = draft()
    addPart(rev.id, { partCode: 'P-001' })
    expect(() => addPart(rev.id, { partCode: 'P-001' })).toThrow(/已存在/)
  })

  it('7 编辑板件数量与材质', () => {
    const rev = draft()
    const part = addPart(rev.id, { partCode: 'P-001', qty: 2 })
    const saved = repo.savePartItem({
      id: part.id,
      revisionId: rev.id,
      partCode: 'P-001',
      name: '侧板改',
      qty: 5,
      material: '304',
      unit: '件'
    })
    expect(saved.qty).toBe(5)
    expect(saved.name).toBe('侧板改')
    expect(saved.material).toBe('304')
  })

  it('8 删除草稿板件后列表同步减少', () => {
    const rev = draft()
    const part = addPart(rev.id, { partCode: 'P-001' })
    repo.deletePartItem(part.id)
    expect(repo.listParts(rev.id)).toHaveLength(0)
  })
})

describe('版本确认、锁定与复制', () => {
  it('9 驳回项未处理前禁止确认版本', () => {
    const rev = draft()
    const part = addPart(rev.id, { partCode: 'P-001' })
    repo.setPartReview(part.id, 'rejected')
    expect(() => repo.confirmRevision(rev.id)).toThrow(/驳回/)
  })

  it('10 空版本禁止确认', () => {
    const rev = draft()
    expect(() => repo.confirmRevision(rev.id)).toThrow(/至少需要一条/)
  })

  it('11 确认后版本锁定并记录确认人时间', () => {
    const rev = confirmedRevision()
    expect(rev.status).toBe('confirmed')
    expect(rev.confirmedBy).toBe('张工')
    expect(rev.confirmedAt).toBeTruthy()
    expect(rev.approvedCount).toBe(2)
  })

  it('12 已确认版本不能修改板件', () => {
    const rev = confirmedRevision()
    const part = repo.listParts(rev.id)[0]
    expect(() => repo.savePartItem({ id: part.id, revisionId: rev.id, partCode: part.partCode, name: '改', qty: 1 })).toThrow(/锁定/)
  })

  it('13 已确认版本不能删除板件', () => {
    const rev = confirmedRevision()
    const part = repo.listParts(rev.id)[0]
    expect(() => repo.deletePartItem(part.id)).toThrow(/锁定/)
  })

  it('14 已确认版本不能再次确认', () => {
    const rev = confirmedRevision()
    expect(() => repo.confirmRevision(rev.id)).toThrow(/锁定/)
  })

  it('15 复制版本自动递增版本号并重置复核状态', () => {
    const rev = confirmedRevision()
    const cloned = repo.cloneRevision(rev.id)
    expect(cloned.revisionNo).toBe('R2')
    expect(cloned.status).toBe('draft')
    expect(cloned.approvedCount).toBe(0)
    expect(repo.listParts(cloned.id).every((item) => item.reviewStatus === 'pending')).toBe(true)
    expect(repo.listParts(cloned.id)).toHaveLength(2)
  })

  it('16 复制版本可以指定新版本号，重复版本号拒绝', () => {
    const rev = confirmedRevision()
    const cloned = repo.cloneRevision(rev.id, 'R-2027')
    expect(cloned.revisionNo).toBe('R-2027')
    expect(() => repo.cloneRevision(rev.id, 'R1')).toThrow(/已存在/)
  })
})

describe('Excel 导入预览与写库', () => {
  it('17 预览正确识别有效行并带原始文件与工作表信息', async () => {
    const file = await makeImportFile([['IMP-1', '侧板', '', 'D-1', 'A', 'Q235B', 4, 1000, 500, 2, '件', '']])
    const preview = await repo.parsePartImportFile(file)
    expect(preview.fileName.endsWith('.xlsx')).toBe(true)
    expect(preview.sheetName).toBe('板件清单')
    expect(preview.rows).toHaveLength(1)
    expect(preview.invalidRows).toHaveLength(0)
    expect(preview.rows[0].qty).toBe(2)
  })

  it('18 预览把空编码、空名称、非正数量列为异常行，不猜测参数', async () => {
    const file = await makeImportFile([
      ['', '缺编码', '', '', '', '', '', '', '', 1, '件', ''],
      ['IMP-A', '', '', '', '', '', '', '', '', 1, '件', ''],
      ['IMP-B', '数量为零', '', '', '', '', '', '', '', 0, '件', ''],
      ['IMP-C', '正常件', '', '', '', '', '', '', '', 2, '件', '']
    ])
    const preview = await repo.parsePartImportFile(file)
    expect(preview.rows.map((row) => row.partCode)).toEqual(['IMP-C'])
    expect(preview.invalidRows).toHaveLength(3)
    expect(preview.invalidRows.map((item) => item.message).join('|')).toMatch(/编码为空.*名称为空.*数量必须大于 0/s)
  })

  it('19 预览识别导入文件内重复板件编码', async () => {
    const file = await makeImportFile([
      ['DUP-1', '板一', '', '', '', '', '', '', '', 1, '件', ''],
      ['DUP-1', '板二', '', '', '', '', '', '', '', 1, '件', '']
    ])
    const preview = await repo.parsePartImportFile(file)
    expect(preview.rows).toHaveLength(1)
    expect(preview.invalidRows[0].message).toContain('重复')
  })

  it('20 导入预览可识别标题行不在第一行的表头', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('拆解表')
    sheet.addRow(['XX 项目板件清单'])
    sheet.addRow(['板件编码*', '名称*', '数量*', '单位'])
    sheet.addRow(['T-1', '顶板', 3, '件'])
    const file = path.join(dir, 'title-row.xlsx')
    await workbook.xlsx.writeFile(file)
    const preview = await repo.parsePartImportFile(file)
    expect(preview.rows[0].partCode).toBe('T-1')
    expect(preview.rows[0].qty).toBe(3)
  })

  it('21 确认导入后写草稿版本并记录源文件哈希', () => {
    const rev = draft()
    const file = path.join(dir, 'source.xlsx')
    writeFileSync(file, 'dummy-excel')
    const result = repo.applyPartImport({ projectId: P1, revisionId: rev.id, sourceFilePath: file, rows: [previewRow(), previewRow({ rowNumber: 3, partCode: 'IMP-2' })] })
    expect(result.inserted).toBe(2)
    expect(result.skipped).toBe(0)
    const updated = repo.listRevisions(P1)[0]
    expect(updated.sourceType).toBe('import')
    expect(updated.sourceFileHash).toHaveLength(64)
    expect(repo.listParts(rev.id)).toHaveLength(2)
  })

  it('22 再次导入同编码板件跳过重复', () => {
    const rev = draft()
    repo.applyPartImport({ projectId: P1, revisionId: rev.id, sourceFilePath: '', rows: [previewRow()] })
    const again = repo.applyPartImport({ projectId: P1, revisionId: rev.id, sourceFilePath: '', rows: [previewRow(), previewRow({ partCode: 'IMP-NEW' })] })
    expect(again.inserted).toBe(1)
    expect(again.skipped).toBe(1)
    expect(repo.listParts(rev.id)).toHaveLength(2)
  })

  it('23 已确认版本禁止导入写入', () => {
    const rev = confirmedRevision()
    expect(() => repo.applyPartImport({ projectId: P1, revisionId: rev.id, sourceFilePath: '', rows: [previewRow()] })).toThrow(/锁定/)
  })

  it('24 导入不能写入其他项目的版本', () => {
    const rev = draft(P2)
    expect(() => repo.applyPartImport({ projectId: P1, revisionId: rev.id, sourceFilePath: '', rows: [previewRow()] })).toThrow(/不属于/)
  })
})

describe('切割批次与数量约束', () => {
  it('25 未确认版本不能生成切割批次', () => {
    const rev = draft()
    addPart(rev.id, { partCode: 'P-001' })
    expect(() => repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })).toThrow(/确认/)
  })

  it('26 跨项目版本不能生成切割批次', () => {
    const rev = confirmedRevision(P2)
    expect(() => repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })).toThrow(/不属于/)
  })

  it('27 生成批次号 CUT-YYYYMMDD-序号 并复制计划数量', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19', owner: '李师傅', equipment: '激光1号' })
    expect(batch.batchNo).toBe('CUT-20261219-01')
    expect(batch.status).toBe('planned')
    expect(batch.itemCount).toBe(2)
    expect(batch.totalPlanned).toBe(3)
    expect(batch.items).toHaveLength(2)
  })

  it('28 同一天第二个批次序号递增', () => {
    const rev = confirmedRevision()
    repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const second = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    expect(second.batchNo).toBe('CUT-20261219-02')
  })

  it('29 录入部分切割结果后批次状态变为切割中', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const item = batch.items!.find((row) => row.partCode === 'P-001')!
    const updated = repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 0 })
    expect(updated.status).toBe('in_progress')
    expect(updated.items!.find((row) => row.partCode === 'P-001')!.completedQty).toBe(1)
  })

  it('30 完成+报废超过计划数量被拒绝', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const item = batch.items!.find((row) => row.partCode === 'P-001')!
    expect(() => repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 2, scrappedQty: 1, reworkedQty: 0 })).toThrow(/不能超过计划数量/)
  })

  it('31 返工数量大于完成+报废被拒绝', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const item = batch.items!.find((row) => row.partCode === 'P-001')!
    expect(() => repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 2, reason: '返工' })).toThrow(/返工数量/)
  })

  it('32 有返工数量必须填写原因/来源记录', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const item = batch.items!.find((row) => row.partCode === 'P-001')!
    expect(() => repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 1 })).toThrow(/返工原因/)
    const ok = repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 1, reason: '尺寸偏大切边返工' })
    expect(ok.items!.find((row) => row.partCode === 'P-001')!.reworkedQty).toBe(1)
  })

  it('33 全部明细完成或报废后批次自动完工，返工报废操作留记录', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const a = batch.items!.find((row) => row.partCode === 'P-001')!
    const b = batch.items!.find((row) => row.partCode === 'P-002')!
    repo.recordCuttingResult({ batchId: batch.id, partItemId: a.partItemId, completedQty: 1, scrappedQty: 1, reworkedQty: 0, reason: '板材裂纹报废' })
    const done = repo.recordCuttingResult({ batchId: batch.id, partItemId: b.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 0 })
    expect(done.status).toBe('completed')
    const history = db.prepare('SELECT COUNT(*) AS n FROM cutting_results WHERE batch_id = ?').get(batch.id) as { n: number }
    expect(Number(history.n)).toBe(2)
    expect(() => repo.recordCuttingResult({ batchId: batch.id, partItemId: b.partItemId, completedQty: 0, scrappedQty: 0, reworkedQty: 0 })).toThrow(/不能再录入/)
  })

  it('34 取消批次后保留记录且禁止继续录入结果', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const cancelled = repo.cancelCuttingBatch(batch.id, '计划变更')
    expect(cancelled.status).toBe('cancelled')
    const item = batch.items![0]
    expect(() => repo.recordCuttingResult({ batchId: batch.id, partItemId: item.partItemId, completedQty: 1, scrappedQty: 0, reworkedQty: 0 })).toThrow(/已取消/)
  })
})

describe('切割文件哈希登记与一致性校验', () => {
  it('35 登记 NC 文件计算 SHA-256 且校验一致为 ok', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const nc = path.join(dir, 'part.nc')
    writeFileSync(nc, 'G0 X0 Y0\nM30')
    const files = repo.registerCuttingFile({ batchId: batch.id, filePath: nc, fileType: 'NC', fileVersion: 'V1' })
    expect(files).toHaveLength(1)
    expect(files[0].fileHash).toHaveLength(64)
    expect(files[0].fileType).toBe('NC')
    const result = repo.checkCuttingFiles(batch.id)
    expect(result[0].status).toBe('ok')
    expect(repo.getCuttingBatchDetail(batch.id)!.files![0].changedFlag).toBe(false)
  })

  it('36 文件内容改动后校验标记 changed 并回写异常标记', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const nc = path.join(dir, 'part.nc')
    writeFileSync(nc, 'G0 X0 Y0\nM30')
    repo.registerCuttingFile({ batchId: batch.id, filePath: nc })
    writeFileSync(nc, 'G0 X9 Y9\nM30')
    const result = repo.checkCuttingFiles(batch.id)
    expect(result[0].status).toBe('changed')
    expect(repo.getCuttingBatchDetail(batch.id)!.files![0].changedFlag).toBe(true)
  })

  it('37 文件丢失后校验标记 missing 并回写异常标记', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const nc = path.join(dir, 'part.nc')
    writeFileSync(nc, 'G0 X0 Y0\nM30')
    repo.registerCuttingFile({ batchId: batch.id, filePath: nc })
    rmSync(nc)
    const result = repo.checkCuttingFiles(batch.id)
    expect(result[0].status).toBe('missing')
    expect(repo.getCuttingBatchDetail(batch.id)!.files![0].changedFlag).toBe(true)
  })
})

describe('组装核对模板、签核与豁免', () => {
  it('38 从切割批次生成组装记录时默认带项目级 5 项检查表', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id, owner: '王工' })
    expect(record.status).toBe('open')
    expect(record.items).toHaveLength(5)
    expect(record.items.every((item) => item.required && item.result === 'pending')).toBe(true)
    expect(record.pendingCount).toBe(5)
  })

  it('39 同一批次不能重复生成组装记录', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    repo.createAssemblyRecord({ batchId: batch.id })
    expect(() => repo.createAssemblyRecord({ batchId: batch.id })).toThrow(/已有组装记录/)
  })

  it('40 项目可保存自定义检查表模板并被后续记录引用', () => {
    const tpl = repo.saveAssemblyTemplate({ projectId: P1, name: '标准组装', items: [{ title: '板件数量' }, { title: '外观检查' }] })
    expect(tpl.items).toHaveLength(2)
    expect(repo.listAssemblyTemplates(P1)).toHaveLength(1)
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id, templateId: tpl.id })
    expect(record.items.map((item) => item.title)).toEqual(['板件数量', '外观检查'])
  })

  it('41 不合格/豁免项必须填写原因，未填拒绝保存', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    const item = record.items[0]
    expect(() => repo.updateAssemblyItem({ id: item.id, result: 'fail', note: '' })).toThrow(/原因/)
    expect(() => repo.updateAssemblyItem({ id: item.id, result: 'waived', note: ' ' })).toThrow(/原因/)
    const failed = repo.updateAssemblyItem({ id: item.id, result: 'fail', note: '缺少侧板 2 件', checkedBy: '王工' })
    expect(failed.failedCount).toBe(1)
  })

  it('42 存在待检查项时禁止正常签核，并报告数量', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    repo.updateAssemblyItem({ id: record.items[0].id, result: 'pass' })
    expect(() => repo.signOffAssembly(record.id, '王工')).toThrow(/4 项待检查/)
  })

  it('43 存在不合格项时禁止正常签核，报告数量', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    for (const item of record.items) repo.updateAssemblyItem({ id: item.id, result: 'pass' })
    repo.updateAssemblyItem({ id: record.items[0].id, result: 'fail', note: '外观划痕' })
    expect(() => repo.signOffAssembly(record.id, '王工')).toThrow(/1 项不合格/)
  })

  it('44 所有必检项合格后可以签核，记录签核人时间与事件', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    for (const item of record.items) repo.updateAssemblyItem({ id: item.id, result: 'pass', checkedBy: '王工' })
    const signed = repo.signOffAssembly(record.id, '王工')
    expect(signed.status).toBe('completed')
    expect(signed.signoffName).toBe('王工')
    expect(signed.signoffAt).toBeTruthy()
    expect(() => repo.signOffAssembly(record.id, '王工')).toThrow(/不能重复签核/)
  })

  it('45 豁免签核必须填豁免人和原因，未完成项保持 pending 不伪装合格', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    expect(() => repo.waiveAssembly({ id: record.id, waivedBy: '', reason: '客户同意' })).toThrow(/豁免人/)
    expect(() => repo.waiveAssembly({ id: record.id, waivedBy: '李经理', reason: ' ' })).toThrow(/原因/)
    const waived = repo.waiveAssembly({ id: record.id, waivedBy: '李经理', reason: '客户书面同意缺项发货' })
    expect(waived.status).toBe('waived')
    expect(waived.waivedBy).toBe('李经理')
    expect(waived.pendingCount).toBe(5)
    expect(waived.items.every((item) => item.result === 'pending')).toBe(true)
  })

  it('46 项目生产时间线按倒序记录所有动作', () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id })
    const item = record.items[0]
    repo.updateAssemblyItem({ id: item.id, result: 'pass' })
    const events = repo.listProductionTimeline(P1)
    const actions = events.map((event) => event.action)
    expect(actions).toContain('revision_confirm')
    expect(actions).toContain('batch_create')
    expect(actions).toContain('assembly_create')
    expect(actions).toContain('assembly_item')
    expect(events[0].createdAt >= events[events.length - 1].createdAt).toBe(true)
  })
})

describe('模板与签核摘要导出', () => {
  it('47 导出板件空模板只有表头和说明，不带任何样例残留数据', async () => {
    const output = path.join(dir, 'part-template.xlsx')
    holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
    const result = await exportPartTemplate()
    expect(result.file).toBe(output)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(output)
    const sheet = workbook.getWorksheet('板件清单')!
    expect(sheet.rowCount).toBe(1)
    expect(String(sheet.getRow(1).getCell(1).value)).toContain('板件编码')
    expect(workbook.getWorksheet('填写说明')!.rowCount).toBeGreaterThan(1)
  })

  it('48 导出组装签核摘要包含摘要、检查项明细与缺件异常清单', async () => {
    const rev = confirmedRevision()
    const batch = repo.createCuttingBatch({ projectId: P1, revisionId: rev.id, plannedDate: '2026-12-19' })
    const record = repo.createAssemblyRecord({ batchId: batch.id, owner: '王工' })
    repo.updateAssemblyItem({ id: record.items[0].id, result: 'fail', note: '缺侧板', checkedBy: '王工' })
    repo.waiveAssembly({ id: record.id, waivedBy: '李经理', reason: '后补' })
    const output = path.join(dir, 'assembly-summary.xlsx')
    holder.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: output })
    const result = await exportAssemblyExcel(record.id)
    expect(result.file).toBe(output)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(output)
    expect(workbook.getWorksheet('签核摘要')!.getRow(4).getCell(2).value).toBe('已豁免')
    expect(workbook.getWorksheet('检查项明细')!.rowCount).toBe(6)
    expect(workbook.getWorksheet('缺件与异常清单')!.rowCount).toBe(6)
  })
})