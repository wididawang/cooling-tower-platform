import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyMigrations } from '../../../test/migrateForTest'
import { ShimDb } from '../../../test/sqliteShim'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@main/db', () => ({ getDb: () => holder.db }))

import * as repo from './engineeringRepo'

let dir: string
let db: ShimDb

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'cooling-engineering-'))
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

function createStdConfig() {
  const model = repo.createModel({ modelCode: 'KBL-100T' })
  const detail = repo.createConfig({
    towerModelId: model.id,
    configurationCode: 'STD',
    configurationName: '标准配置',
    productCategory: 'closed'
  })
  return { model, detail }
}

describe('工程资料库仓库', () => {
  it('新建塔型和配置：自动生成 V1 版本和一张用料卡，没物料时给出完整性提示', () => {
    const model = repo.createModel({ modelCode: 'KBL-100T' })
    expect(repo.listModels()).toHaveLength(1)
    expect(repo.listModels()[0]?.configCount).toBe(0)

    const detail = repo.createConfig({
      towerModelId: model.id,
      configurationCode: 'STD',
      configurationName: '标准配置',
      productCategory: 'closed'
    })
    expect(detail.config.configurationCode).toBe('STD')
    expect(detail.config.currentRevisionCode).toBe('V1')
    expect(detail.revisions).toHaveLength(1)
    expect(detail.revisions[0]?.status).toBe('published')
    expect(detail.materials).toHaveLength(0)
    expect(detail.issues.map((issue) => issue.code)).toContain('NO_MATERIALS')

    const card = db
      .prepare('SELECT id, configuration_id FROM material_cards WHERE configuration_id = ?')
      .get(detail.config.id) as { id: string; configuration_id: string } | undefined
    expect(card?.configuration_id).toBe(detail.config.id)
    // 新配置的卡不算 V3.0 旧卡
    expect(repo.listModels()[0]?.configCount).toBe(1)
  })

  it('新增物料、改物料、删物料每次都自动升版，旧版本置为历史', () => {
    const { detail } = createStdConfig()

    const afterAdd = repo.addMaterial({
      configurationId: detail.config.id,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 6
    })
    expect(afterAdd.materials).toHaveLength(1)
    expect(afterAdd.config.currentRevisionCode).toBe('V2')
    expect(afterAdd.revisions.map((rev) => rev.revisionCode)).toEqual(['V2', 'V1'])
    expect(afterAdd.revisions.find((rev) => rev.revisionCode === 'V1')?.status).toBe('obsolete')

    const materialId = afterAdd.materials[0]?.id as string
    const afterUpdate = repo.updateMaterial({
      id: materialId,
      configurationId: detail.config.id,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 8
    })
    expect(afterUpdate.materials[0]?.qtyPerTower).toBe(8)
    expect(afterUpdate.config.currentRevisionCode).toBe('V3')

    // 保存一模一样的值不升版
    const same = repo.updateMaterial({
      id: materialId,
      configurationId: detail.config.id,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 8
    })
    expect(same.config.currentRevisionCode).toBe('V3')

    const afterRemove = repo.removeMaterial({ id: materialId, configurationId: detail.config.id })
    expect(afterRemove.materials).toHaveLength(0)
    expect(afterRemove.config.currentRevisionCode).toBe('V4')
    expect(afterRemove.issues.map((issue) => issue.code)).toContain('NO_MATERIALS')
  })

  it('规格参数增改删自动升版，属性代码在同一配置内唯一', () => {
    const { detail } = createStdConfig()
    const afterAdd = repo.saveSpec({
      configurationId: detail.config.id,
      attributeKey: 'flow',
      attributeName: '冷却水量',
      attributeValue: '100',
      unit: 'm³/h'
    })
    expect(afterAdd.specs).toHaveLength(1)
    expect(afterAdd.config.currentRevisionCode).toBe('V2')

    const specId = afterAdd.specs[0]?.id as string
    const afterEdit = repo.saveSpec({
      id: specId,
      configurationId: detail.config.id,
      attributeKey: 'flow',
      attributeName: '冷却水量',
      attributeValue: '120',
      unit: 'm³/h'
    })
    expect(afterEdit.specs[0]?.attributeValue).toBe('120')
    expect(afterEdit.config.currentRevisionCode).toBe('V3')

    expect(() =>
      repo.saveSpec({
        configurationId: detail.config.id,
        attributeKey: 'flow',
        attributeName: '另一个',
        attributeValue: '1'
      })
    ).toThrow(/已存在|重复/)

    const afterRemove = repo.removeSpec({ id: specId, configurationId: detail.config.id })
    expect(afterRemove.specs).toHaveLength(0)
    expect(afterRemove.config.currentRevisionCode).toBe('V4')
  })

  it('同塔型配置代码不能重复；复制配置带上规格、物料并生成独立 V1', () => {
    const { model, detail } = createStdConfig()
    expect(() =>
      repo.createConfig({
        towerModelId: model.id,
        configurationCode: 'std',
        configurationName: '重复代码'
      })
    ).toThrow(/配置代码/)

    repo.saveSpec({
      configurationId: detail.config.id,
      attributeKey: 'flow',
      attributeName: '冷却水量',
      attributeValue: '100'
    })
    repo.addMaterial({
      configurationId: detail.config.id,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 6
    })

    const copy = repo.duplicateConfig({
      sourceId: detail.config.id,
      configurationCode: 'ENH',
      configurationName: '增强配置'
    })
    expect(copy.config.configurationCode).toBe('ENH')
    expect(copy.config.currentRevisionCode).toBe('V1')
    expect(copy.specs).toHaveLength(1)
    expect(copy.materials).toHaveLength(1)
    expect(copy.materials[0]?.qtyPerTower).toBe(6)
    // 复制出来的物料是新行、挂在新配置的卡上，来源配置不受影响
    expect(copy.materials[0]?.id).not.toBe(repo.getConfigDetail(detail.config.id).materials[0]?.id)
    expect(repo.listConfigs(model.id)).toHaveLength(2)
  })

  it('编辑配置信息：内容变了才升版；停用后完整性检查报错', () => {
    const { detail } = createStdConfig()
    const same = repo.updateConfig({
      id: detail.config.id,
      configurationName: detail.config.configurationName,
      productCategory: detail.config.productCategory ?? undefined,
      description: detail.config.description ?? undefined
    })
    expect(same.config.currentRevisionCode).toBe('V1')

    const renamed = repo.updateConfig({
      id: detail.config.id,
      configurationName: '标准配置（改）',
      productCategory: 'closed'
    })
    expect(renamed.config.currentRevisionCode).toBe('V2')

    const disabled = repo.updateConfig({
      id: detail.config.id,
      configurationName: '标准配置（改）',
      status: 'disabled'
    })
    expect(disabled.config.status).toBe('disabled')
    expect(disabled.issues.map((issue) => issue.code)).toContain('CONFIG_DISABLED')
  })

  it('删除配置：连带物料、用料卡、规格、版本和文件绑定一起清掉，其他配置不受影响', () => {
    const { model, detail } = createStdConfig()
    repo.addMaterial({
      configurationId: detail.config.id,
      category: '冷却器',
      spec: '6×L-100',
      unit: '台',
      qtyPerTower: 6
    })
    repo.saveSpec({
      configurationId: detail.config.id,
      attributeKey: 'length',
      attributeName: '长度',
      attributeValue: '100',
      unit: 'm'
    })
    db.prepare(
      "INSERT INTO engineering_file_sets (id, configuration_id, created_at, updated_at) VALUES ('fs-1', ?, 'now', 'now')"
    ).run(detail.config.id)
    db.prepare(
      `INSERT INTO engineering_file_entries (id, file_set_id, relative_path, absolute_path, file_name, created_at, updated_at)
       VALUES ('fe-1', 'fs-1', 'cad/a.dwg', 'G:/x/a.dwg', 'a.dwg', 'now', 'now')`
    ).run()
    const other = repo.createConfig({
      towerModelId: model.id,
      configurationCode: 'ENH',
      configurationName: '增强配置',
      productCategory: 'closed'
    })

    repo.removeConfig(detail.config.id)

    expect(repo.listConfigs(model.id).map((cfg) => cfg.configurationCode)).toEqual(['ENH'])
    expect(repo.getConfigDetail(other.config.id).config.configurationCode).toBe('ENH')
    expect(repo.listModels()[0]?.configCount).toBe(1)
    const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
    expect(count('SELECT COUNT(*) AS n FROM material_cards')).toBe(1)
    expect(count('SELECT COUNT(*) AS n FROM materials')).toBe(0)
    expect(count('SELECT COUNT(*) AS n FROM configuration_specs')).toBe(0)
    expect(count('SELECT COUNT(*) AS n FROM configuration_revisions')).toBe(1)
    expect(count('SELECT COUNT(*) AS n FROM engineering_file_sets')).toBe(0)
    expect(count('SELECT COUNT(*) AS n FROM engineering_file_entries')).toBe(0)
  })

  it('删除塔型：塔型下还有配置时拒删，删空配置后可以删', () => {
    const { model, detail } = createStdConfig()
    expect(() => repo.removeModel(model.id)).toThrowError(/先删配置/)
    expect(repo.listModels()).toHaveLength(1)

    repo.removeConfig(detail.config.id)
    repo.removeModel(model.id)
    expect(repo.listModels()).toHaveLength(0)
  })

  it('客户确认数量留空：导入时带上标记、详情不再报错，填上数量后标记自动取消', () => {
    const { detail } = createStdConfig()
    const imported = repo.importMaterials({
      configurationId: detail.config.id,
      mode: 'replace',
      sourceName: '某采购清单.xlsx',
      rows: [
        { category: '板件', spec: '2400*1250*1.8', unit: '张', qtyPerTower: 37 },
        { category: '辅机', spec: '暂定', unit: '件', qtyPerTower: null, qtyBlankConfirmed: true }
      ]
    })
    expect(imported.added).toBe(2)
    const blankRow = imported.detail.materials.find((row) => row.category === '辅机')
    expect(blankRow?.qtyBlankConfirmed).toBe(true)
    expect(imported.detail.issues.map((issue) => issue.code)).not.toContain('QTY_MISSING')

    // 点「客户确认数量留空」：把还没确认的漏填行一次标记，只升一次版本
    const withBlank = repo.addMaterial({
      configurationId: detail.config.id,
      category: '弯头',
      spec: 'Φ22*60*0.6',
      unit: '个',
      qtyPerTower: null
    })
    expect(withBlank.issues.filter((issue) => issue.code === 'QTY_MISSING')).toHaveLength(1)
    const revBefore = withBlank.revisions.length
    const confirmed = repo.confirmBlankQty({ configurationId: detail.config.id })
    expect(confirmed.issues.map((issue) => issue.code)).not.toContain('QTY_MISSING')
    expect(confirmed.revisions).toHaveLength(revBefore + 1)
    expect(confirmed.materials.find((row) => row.category === '弯头')?.qtyBlankConfirmed).toBe(true)
    // 已经都确认过再点不升版
    const again = repo.confirmBlankQty({ configurationId: detail.config.id })
    expect(again.revisions).toHaveLength(revBefore + 1)

    // 填上数量后留空标记自动取消
    const filled = repo.updateMaterial({
      id: confirmed.materials.find((row) => row.category === '弯头')?.id as string,
      configurationId: detail.config.id,
      category: '弯头',
      spec: 'Φ22*60*0.6',
      unit: '个',
      qtyPerTower: 16
    })
    const filledRow = filled.materials.find((row) => row.category === '弯头')
    expect(filledRow?.qtyPerTower).toBe(16)
    expect(filledRow?.qtyBlankConfirmed).toBe(false)
  })

  it('用料自定义排序：导入按文件顺序，拖动调整后升版保存，新增行排最后，非法列表拒绝', () => {
    const { detail } = createStdConfig()
    const imported = repo.importMaterials({
      configurationId: detail.config.id,
      mode: 'replace',
      sourceName: '采购清单.xlsx',
      rows: [
        { category: '水箱', spec: '3T', unit: '台', qtyPerTower: 1 },
        { category: '板件', spec: '2400*1250*1.8', unit: '张', qtyPerTower: 37 },
        { category: '风机', spec: '11# 3kw', unit: '台', qtyPerTower: 3 }
      ]
    })
    expect(imported.detail.materials.map((row) => row.category)).toEqual(['水箱', '板件', '风机'])

    // 把风机拖到最前面
    const ids = imported.detail.materials.map((row) => row.id)
    const reordered = repo.reorderMaterials({
      configurationId: detail.config.id,
      orderedIds: [ids[2] as string, ids[0] as string, ids[1] as string]
    })
    expect(reordered.materials.map((row) => row.category)).toEqual(['风机', '水箱', '板件'])
    expect(reordered.materials.map((row) => row.sortOrder)).toEqual([0, 1, 2])
    expect(reordered.config.currentRevisionCode).toBe('V3')
    expect(reordered.revisions[0]?.note).toBe('调整用料排序')
    // 重读详情顺序保持
    expect(repo.getConfigDetail(detail.config.id).materials.map((row) => row.category)).toEqual(['风机', '水箱', '板件'])

    // 顺序没变不升版
    const same = repo.reorderMaterials({
      configurationId: detail.config.id,
      orderedIds: reordered.materials.map((row) => row.id)
    })
    expect(same.config.currentRevisionCode).toBe('V3')

    // 新增物料排在最后
    const added = repo.addMaterial({
      configurationId: detail.config.id,
      category: '辅机',
      spec: '暂定',
      unit: '件',
      qtyPerTower: null
    })
    expect(added.materials.map((row) => row.category)).toEqual(['风机', '水箱', '板件', '辅机'])

    // 缺行 / 重复 / 外来 ID 都拒绝
    expect(() =>
      repo.reorderMaterials({ configurationId: detail.config.id, orderedIds: ids.slice(0, 2) })
    ).toThrowError(/刷新/)
    expect(() =>
      repo.reorderMaterials({ configurationId: detail.config.id, orderedIds: [ids[0] as string, ids[0] as string, ids[1] as string] })
    ).toThrowError(/刷新/)
    expect(() =>
      repo.reorderMaterials({ configurationId: detail.config.id, orderedIds: [...ids, 'not-exist'] })
    ).toThrowError(/刷新/)

    // 复制配置保持自定义顺序
    const model = repo.listModels()[0]
    const copy = repo.duplicateConfig({
      sourceId: detail.config.id,
      configurationCode: 'COPY',
      configurationName: '复制配置'
    })
    expect(copy.materials.map((row) => row.category)).toEqual(['风机', '水箱', '板件', '辅机'])
    expect(model?.id).toBeTruthy()
  })
})