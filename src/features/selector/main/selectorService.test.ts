import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
import { saveFileBinding, scanFileSet } from '@features/engineering/main/fileSetRepo'
import { buildScheme } from './selectorService'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-selector-'))
  db = new ShimDb(path.join(dir, 'test.db'))
  db.pragma('foreign_keys = ON')
  applyMigrations(db)
  holder.db = db
})

afterEach(() => {
  holder.db = null
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function seed() {
  const model = engineeringRepo.createModel({ modelCode: 'KBL-100T' })
  const std = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: 'STD',
    configurationName: '标准配置',
    productCategory: 'closed'
  })
  engineeringRepo.saveSpec({
    configurationId: std.config.id,
    attributeKey: 'flow',
    attributeName: '冷却水量',
    attributeValue: '100',
    unit: 'm³/h'
  })
  engineeringRepo.addMaterial({
    configurationId: std.config.id,
    category: '冷却器',
    spec: '6×L-100',
    unit: '台',
    qtyPerTower: 6
  })
  engineeringRepo.addMaterial({
    configurationId: std.config.id,
    category: '板件',
    spec: '1000×1000×2',
    unit: '件',
    qtyPerTower: 4
  })
  const enh = engineeringRepo.createConfig({
    towerModelId: model.id,
    configurationCode: 'ENH',
    configurationName: '加强配置',
    productCategory: 'closed'
  })
  engineeringRepo.addMaterial({
    configurationId: enh.config.id,
    category: '冷却器',
    spec: '8×L-100',
    unit: '台',
    qtyPerTower: 8
  })
  return { model, std, enh }
}

describe('智能选型服务', () => {
  it('按配置 ID 精确取当前版本与单台用料，计算 5 台采购清单并带规格参数', () => {
    const { std } = seed()
    const scheme = buildScheme({ configurationId: std.config.id, towerQty: 5, customerName: '测试客户', note: '加急' })

    expect(scheme.customer).toEqual({ name: '测试客户', note: '加急' })
    expect(scheme.config.modelCode).toBe('KBL-100T')
    expect(scheme.config.configurationName).toBe('标准配置')
    expect(scheme.revision?.status).toBe('published')
    // 新建 V1 → 加规格 V2 → 加两条物料 V3、V4
    expect(scheme.revision?.revisionCode).toBe('V4')
    expect(scheme.specs).toHaveLength(1)
    expect(scheme.specs[0]?.attributeName).toBe('冷却水量')
    expect(scheme.rows.map((row) => [row.spec, row.qty])).toEqual([
      ['6×L-100', 30],
      ['1000×1000×2', 20]
    ])
    expect(scheme.steps[0]?.formula).toBe('6 × 5 台 = 30')
    expect(scheme.engineeringFiles.status).toBe('not_bound')
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
  })

  it('切换配置：只取所选配置自己的用料，不带出别的配置资料', () => {
    const { std, enh } = seed()
    const enhScheme = buildScheme({ configurationId: enh.config.id, towerQty: 5 })
    expect(enhScheme.config.configurationCode).toBe('ENH')
    expect(enhScheme.rows.map((row) => [row.spec, row.qty])).toEqual([['8×L-100', 40]])

    const stdScheme = buildScheme({ configurationId: std.config.id, towerQty: 5 })
    expect(stdScheme.rows).toHaveLength(2)
  })

  it('配置停用 → 异常里有 CONFIG_DISABLED；缺物料 → NO_MATERIALS', () => {
    const { std } = seed()
    engineeringRepo.updateConfig({ id: std.config.id, configurationName: '标准配置', status: 'disabled' })
    const disabled = buildScheme({ configurationId: std.config.id, towerQty: 2 })
    expect(disabled.issues.map((issue) => issue.code)).toContain('CONFIG_DISABLED')

    const model = engineeringRepo.createModel({ modelCode: '100K' })
    const emptyCfg = engineeringRepo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '空配置',
      productCategory: 'open'
    })
    const empty = buildScheme({ configurationId: emptyCfg.config.id, towerQty: 2 })
    expect(empty.rows).toEqual([])
    expect(empty.issues.map((issue) => issue.code)).toContain('NO_MATERIALS')
  })

  it('单台用量为空：方案行保留、总量为 null，异常里同时有配置检查与计算的 QTY_MISSING 且只报一次', () => {
    const model = engineeringRepo.createModel({ modelCode: 'KBL-200T' })
    const cfg = engineeringRepo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '标准配置',
      productCategory: 'closed'
    })
    engineeringRepo.addMaterial({
      configurationId: cfg.config.id,
      category: '冷却器',
      spec: '6×L-200',
      unit: '台',
      qtyPerTower: null
    })
    const scheme = buildScheme({ configurationId: cfg.config.id, towerQty: 3 })
    expect(scheme.rows).toHaveLength(1)
    expect(scheme.rows[0]?.qty).toBeNull()
    const missing = scheme.issues.filter((issue) => issue.code === 'QTY_MISSING')
    expect(missing).toHaveLength(1)
    expect(missing[0]?.level).toBe('error')
  })

  it('配置不存在直接报错，不做名称模糊匹配兜底', () => {
    seed()
    expect(() => buildScheme({ configurationId: 'not-exists', towerQty: 1 })).toThrow()
  })

  it('工程文件已绑定：方案返回真实 CAD/Inventor 路径与索引；主图丢失时给出错误级文件异常', () => {
    const { std } = seed()
    const root = path.join(dir, '工程资料')
    const cadDir = path.join(root, 'CAD')
    const invDir = path.join(root, 'Inventor')
    mkdirSync(cadDir, { recursive: true })
    mkdirSync(invDir, { recursive: true })
    const cadMain = path.join(cadDir, 'KBL-100T总图.dwg')
    writeFileSync(cadMain, 'dwg')
    const iam = path.join(invDir, 'KBL-100T.iam')
    writeFileSync(iam, Buffer.from('refs: part.ipt', 'utf16le'))
    saveFileBinding({
      configurationId: std.config.id,
      sourceRoot: root,
      cadDirectory: cadDir,
      cadMainFile: cadMain,
      inventorDirectory: invDir,
      inventorAssemblyFile: iam
    })
    scanFileSet(std.config.id)

    const scheme = buildScheme({ configurationId: std.config.id, towerQty: 2 })
    expect(scheme.engineeringFiles.status).toBe('bound')
    expect(scheme.engineeringFiles.set?.cadMainFile).toBe(cadMain)
    expect(scheme.engineeringFiles.set?.inventorAssemblyFile).toBe(iam)
    expect(scheme.engineeringFiles.entries.map((entry) => entry.fileRole).sort()).toEqual(['cad_main', 'iam'])
    expect(scheme.engineeringFiles.entries.every((entry) => entry.existsStatus === 'exists')).toBe(true)
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
    // 装配里引用的 part.ipt 不在目录里 → 只在文件异常里给提示级核对结果
    expect(scheme.issues.some((issue) => issue.code === 'INVENTOR_DEP_MISSING' && issue.source === 'file')).toBe(true)

    rmSync(cadMain)
    const lost = buildScheme({ configurationId: std.config.id, towerQty: 2 })
    expect(lost.issues.some((issue) => issue.code === 'CAD_MAIN_MISSING' && issue.level === 'error')).toBe(true)
  })
})