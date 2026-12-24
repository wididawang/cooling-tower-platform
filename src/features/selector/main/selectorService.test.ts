import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as engineeringRepo from '@features/engineering/main/engineeringRepo'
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
  it('按配置 ID 精确取当前版本与单台用料，计算 5 台采购清单并带规格参数', async () => {
    const { std } = seed()
    const scheme = await buildScheme({ configurationId: std.config.id, towerQty: 5, customerName: '测试客户', note: '加急' })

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

  it('切换配置：只取所选配置自己的用料，不带出别的配置资料', async () => {
    const { std, enh } = seed()
    const enhScheme = await buildScheme({ configurationId: enh.config.id, towerQty: 5 })
    expect(enhScheme.config.configurationCode).toBe('ENH')
    expect(enhScheme.rows.map((row) => [row.spec, row.qty])).toEqual([['8×L-100', 40]])

    const stdScheme = await buildScheme({ configurationId: std.config.id, towerQty: 5 })
    expect(stdScheme.rows).toHaveLength(2)
  })

  it('配置停用 → 异常里有 CONFIG_DISABLED；缺物料 → NO_MATERIALS', async () => {
    const { std } = seed()
    engineeringRepo.updateConfig({ id: std.config.id, configurationName: '标准配置', status: 'disabled' })
    const disabled = await buildScheme({ configurationId: std.config.id, towerQty: 2 })
    expect(disabled.issues.map((issue) => issue.code)).toContain('CONFIG_DISABLED')

    const model = engineeringRepo.createModel({ modelCode: '100K' })
    const emptyCfg = engineeringRepo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '空配置',
      productCategory: 'open'
    })
    const empty = await buildScheme({ configurationId: emptyCfg.config.id, towerQty: 2 })
    expect(empty.rows).toEqual([])
    expect(empty.issues.map((issue) => issue.code)).toContain('NO_MATERIALS')
  })

  it('单台用量为空：方案行保留、总量为 null，异常里同时有配置检查与计算的 QTY_MISSING 且只报一次', async () => {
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
    const scheme = await buildScheme({ configurationId: cfg.config.id, towerQty: 3 })
    expect(scheme.rows).toHaveLength(1)
    expect(scheme.rows[0]?.qty).toBeNull()
    const missing = scheme.issues.filter((issue) => issue.code === 'QTY_MISSING')
    expect(missing).toHaveLength(1)
    expect(missing[0]?.level).toBe('error')
  })

  it('配置不存在直接报错，不做名称模糊匹配兜底', async () => {
    seed()
    await expect(buildScheme({ configurationId: 'not-exists', towerQty: 1 })).rejects.toThrow()
  })

  it('第 10 阶段：方案不再读取历史外部工程路径，统一走内置资料库说明', async () => {
    const { std } = seed()
    // 即使数据库里还留着历史绑定路径（包括不存在的盘符），方案生成也不访问它
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO engineering_file_sets (
         id, configuration_id, revision_id, cad_directory, cad_main_file,
         inventor_directory, inventor_assembly_file, source_root, created_at, updated_at
       ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'legacy-set',
      std.config.id,
      'Z:\\不存在的历史CAD目录',
      'Z:\\不存在的历史CAD目录\\总图.dwg',
      'Z:\\不存在的历史Inventor目录',
      'Z:\\不存在的历史Inventor目录\\总装.iam',
      'Z:\\不存在的历史根目录',
      now,
      now
    )
    db.prepare(
      `INSERT INTO engineering_file_entries (
         id, file_set_id, relative_path, absolute_path, file_name, file_extension, file_role,
         file_size, modified_at, file_hash, exists_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      'legacy-entry',
      'legacy-set',
      'cad/总图.dwg',
      'Z:\\不存在的历史CAD目录\\总图.dwg',
      '总图.dwg',
      'dwg',
      'cad_main',
      100,
      now,
      'exists',
      now,
      now
    )

    const scheme = await buildScheme({ configurationId: std.config.id, towerQty: 2 })
    expect(scheme.engineeringFiles.status).toBe('not_bound')
    expect(scheme.engineeringFiles.set).toBeNull()
    expect(scheme.engineeringFiles.entries).toEqual([])
    expect(scheme.engineeringFiles.note).toContain('内置资料库')
    expect(scheme.engineeringFiles.issues).toEqual([])
    expect(scheme.issues.some((issue) => issue.source === 'file')).toBe(false)
    expect(scheme.library.context.files).toEqual([])
    expect(scheme.issues.filter((issue) => issue.level === 'error')).toEqual([])
  })
})