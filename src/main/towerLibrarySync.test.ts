import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildTowersDataJs,
  hashContent,
  readTowersSyncInfo,
  readTowersSyncSnapshot,
  saveTowerLibraryData,
  serializeTowersJson,
  TOWERS_BACKUP_KEEP,
  validateTowersDocument,
  type TowersDocument,
  type TowersTower
} from './towerLibrarySync'

const SYNC_HEADER =
  '/* 自动生成，不要手改：源文件 data/towers.json，改完运行 node tools/sync-data.mjs */\n'

function makeDoc(overrides: Partial<TowersDocument> = {}): TowersDocument {
  const base: TowersDocument = {
    schemaVersion: 1,
    updatedAt: '2026-12-25T12:21:30+08:00',
    materialTemplates: [
      {
        key: 'fan',
        label: '风机',
        group: '风与水',
        defaultUnit: '台',
        defaultQtyPerTower: 1,
        builtin: true,
        note: ''
      },
      {
        key: 'spray-branch',
        label: '喷淋分管',
        group: '换热与管路',
        defaultUnit: '米',
        defaultQtyPerTower: 1,
        builtin: true,
        note: ''
      }
    ],
    towers: [
      {
        id: 'tw_1',
        modelCode: 'KBL-100T',
        towerQty: 1,
        status: 'draft',
        note: '',
        materials: [
          {
            id: 'm_1',
            categoryKey: 'fan',
            category: '风机',
            name: '',
            spec: 'Φ2000',
            unit: '台',
            qtyPerTower: 1,
            note: ''
          },
          {
            id: 'm_2',
            categoryKey: 'spray-branch',
            category: '喷淋分管',
            name: '',
            spec: 'DN50',
            unit: '米',
            qtyPerTower: 12.5,
            note: ''
          }
        ],
        createdAt: '2026-12-25T10:00:00+08:00',
        updatedAt: '2026-12-25T10:00:00+08:00'
      }
    ]
  }
  return { ...base, ...overrides }
}

function cloneDoc(doc: TowersDocument = makeDoc()): TowersDocument {
  return JSON.parse(JSON.stringify(doc)) as TowersDocument
}

function updatedDoc(updatedAt: string, modelCode = 'KBL-100T'): TowersDocument {
  const doc = cloneDoc(makeDoc({ updatedAt }))
  doc.towers[0].modelCode = modelCode
  return doc
}

const createdRoots: string[] = []

afterEach(async () => {
  while (createdRoots.length > 0) {
    const root = createdRoots.pop()
    if (root) await fs.rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
})

interface SkillFixture {
  root: string
  skillDir: string
  jsonPath: string
  jsPath: string
  backupDir: string
  baseHash: string
  originalJson: string
  originalJs: string
}

async function createSkillFixture(doc: TowersDocument = makeDoc()): Promise<SkillFixture> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lctera-tower-sync-'))
  createdRoots.push(root)
  const skillDir = path.join(root, 'cooling-tower-library')
  const dataDir = path.join(skillDir, 'data')
  const templatesDataDir = path.join(skillDir, 'templates', 'data')
  await fs.mkdir(dataDir, { recursive: true })
  await fs.mkdir(templatesDataDir, { recursive: true })
  const jsonPath = path.join(dataDir, 'towers.json')
  const jsPath = path.join(templatesDataDir, 'towers-data.js')
  const originalJson = serializeTowersJson(doc)
  const originalJs = buildTowersDataJs(doc)
  await fs.writeFile(jsonPath, originalJson, 'utf8')
  await fs.writeFile(jsPath, originalJs, 'utf8')
  return {
    root,
    skillDir,
    jsonPath,
    jsPath,
    backupDir: path.join(dataDir, 'backups'),
    baseHash: hashContent(originalJson),
    originalJson,
    originalJs
  }
}

async function listNames(dir: string): Promise<string[]> {
  return (await fs.readdir(dir)).sort()
}

describe('塔型数据校验', () => {
  it('合法文档通过校验，并按约定字段顺序重建', () => {
    const result = validateTowersDocument(makeDoc())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.doc)).toEqual(['schemaVersion', 'updatedAt', 'materialTemplates', 'towers'])
    expect(Object.keys(result.doc.towers[0])).toEqual([
      'id',
      'modelCode',
      'towerQty',
      'status',
      'note',
      'materials',
      'createdAt',
      'updatedAt'
    ])
    expect(Object.keys(result.doc.towers[0].materials[0])).toEqual([
      'id',
      'categoryKey',
      'category',
      'name',
      'spec',
      'unit',
      'qtyPerTower',
      'note'
    ])
    expect(Object.keys(result.doc.materialTemplates[0])).toEqual([
      'key',
      'label',
      'group',
      'defaultUnit',
      'defaultQtyPerTower',
      'builtin',
      'note'
    ])
  })

  it('configurationName 缺失可通过；旧数据带该字段接受但规范化丢弃', () => {
    const without = cloneDoc()
    expect('configurationName' in without.towers[0]).toBe(false)
    expect(validateTowersDocument(without).ok).toBe(true)

    const legacy = cloneDoc() as unknown as Record<string, unknown>
    ;(legacy.towers as Array<Record<string, unknown>>)[0].configurationName = '单排24根'
    const result = validateTowersDocument(legacy)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect('configurationName' in result.doc.towers[0]).toBe(false)
    expect(serializeTowersJson(result.doc)).not.toContain('configurationName')

    const bad = cloneDoc() as unknown as Record<string, unknown>
    ;(bad.towers as Array<Record<string, unknown>>)[0].configurationName = 123
    expect(validateTowersDocument(bad).ok).toBe(false)
  })

  it('允许空明细行与空数量（null）', () => {
    const doc = cloneDoc()
    doc.towers[0].materials[0].qtyPerTower = null
    doc.towers[0].materials = []
    expect(validateTowersDocument(doc).ok).toBe(true)
  })

  it('顶层不是对象直接拒绝', () => {
    const result = validateTowersDocument(null)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/顶层必须是对象/)
  })

  const cases: Array<[string, (doc: TowersDocument) => void, RegExp]> = [
    ['schemaVersion 不为 1', (d) => ((d as unknown as Record<string, unknown>).schemaVersion = 2), /schemaVersion/],
    ['updatedAt 不是 ISO 时间', (d) => (d.updatedAt = '2026-12-25 12:21:30'), /updatedAt/],
    [
      '顶层出现未知字段',
      (d) => ((d as unknown as Record<string, unknown>).extra = true),
      /顶层 出现未知字段 extra/
    ],
    ['分类模板为空', (d) => (d.materialTemplates = []), /materialTemplates 不能为空/],
    ['分类 key 含大写', (d) => (d.materialTemplates[0].key = 'Fan'), /小写字母/],
    ['分类 key 重复', (d) => d.materialTemplates.push({ ...d.materialTemplates[0], label: '另一个' }), /重复/],
    ['塔型缺字段', (d) => delete (d.towers[0] as unknown as Record<string, unknown>).note, /缺少字段 note/],
    [
      '塔型出现未知字段',
      (d) => ((d.towers[0] as unknown as Record<string, unknown>).extra = 1),
      /出现未知字段 extra/
    ],
    ['塔型 id 重复', (d) => d.towers.push({ ...cloneDoc().towers[0], modelCode: 'KBL-200T' }), /id 重复/],
    [
      '塔型型号重复（忽略大小写和首尾空格）',
      (d) => d.towers.push({ ...cloneDoc().towers[0], id: 'tw_2', modelCode: ' kbl-100t ' }),
      /塔型型号重复/
    ],
    ['塔型数量为 0', (d) => (d.towers[0].towerQty = 0), /towerQty/],
    ['塔型数量为小数', (d) => (d.towers[0].towerQty = 1.5), /towerQty/],
    [
      '塔型状态非法',
      (d) => (d.towers[0].status = 'deleted' as TowersTower['status']),
      /status/
    ],
    ['明细行指向不存在的分类', (d) => (d.towers[0].materials[0].categoryKey = 'ghost'), /不属于任何组件分类/],
    ['明细行数量为负', (d) => (d.towers[0].materials[0].qtyPerTower = -1), /qtyPerTower/],
    ['明细行整件单位填小数', (d) => (d.towers[0].materials[0].qtyPerTower = 1.5), /只能填整数/],
    ['明细行数量是字符串', (d) => (d.towers[0].materials[0].qtyPerTower = '1' as unknown as number), /qtyPerTower/],
    ['明细行缺字段', (d) => delete (d.towers[0].materials[0] as unknown as Record<string, unknown>).spec, /缺少字段 spec/]
  ]

  it.each(cases)('拒绝非法数据：%s', (_name, mutate, pattern) => {
    const doc = cloneDoc()
    mutate(doc)
    const result = validateTowersDocument(doc)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(pattern)
  })
})

describe('落盘格式与 tools/sync-data.mjs 保持一致', () => {
  it('towers.json 为 2 空格缩进 + 末尾换行；towers-data.js 头部与脚本一致', () => {
    const doc = validateTowersDocument(makeDoc())
    expect(doc.ok).toBe(true)
    if (!doc.ok) return
    const jsonText = serializeTowersJson(doc.doc)
    expect(jsonText.endsWith('}\n')).toBe(true)
    expect(JSON.parse(jsonText)).toEqual(doc.doc)

    const jsText = buildTowersDataJs(doc.doc)
    expect(jsText.startsWith(SYNC_HEADER)).toBe(true)
    expect(jsText).toBe(`${SYNC_HEADER}window.TOWER_LIBRARY_DATA = ${JSON.stringify(doc.doc, null, 2)};\n`)
  })
})

describe('Skill 数据写回', () => {
  it('写入成功后两个文件一致，并生成旧文件备份', async () => {
    const fixture = await createSkillFixture()
    const next = updatedDoc('2026-12-25T13:00:00+08:00', 'KBL-250T')

    const result = await saveTowerLibraryData(fixture.skillDir, { data: next, baseHash: fixture.baseHash })
    expect(result.code).toBe('saved')
    if (result.code !== 'saved') return

    const savedJson = await fs.readFile(fixture.jsonPath, 'utf8')
    const savedJs = await fs.readFile(fixture.jsPath, 'utf8')
    expect(savedJson).toBe(serializeTowersJson(next))
    expect(savedJs).toBe(buildTowersDataJs(next))
    expect(result.hash).toBe(hashContent(savedJson))
    expect(result.updatedAt).toBe('2026-12-25T13:00:00+08:00')
    expect(savedJson).toContain('KBL-250T')

    expect(result.backupFile.startsWith('data/backups/towers-')).toBe(true)
    const backupPath = path.join(fixture.skillDir, ...result.backupFile.split('/'))
    expect(await fs.readFile(backupPath, 'utf8')).toBe(fixture.originalJson)
    expect(await listNames(path.join(fixture.skillDir, 'data'))).toEqual(['backups', 'towers.json'])
    expect(await listNames(path.join(fixture.skillDir, 'templates', 'data'))).toEqual(['towers-data.js'])

    const info = await readTowersSyncInfo(fixture.skillDir)
    expect(info).toEqual({ hash: result.hash, updatedAt: '2026-12-25T13:00:00+08:00' })
    const snapshot = await readTowersSyncSnapshot(fixture.skillDir)
    expect(snapshot).toEqual({ hash: result.hash, updatedAt: '2026-12-25T13:00:00+08:00', data: next })
  })

  it('快照读取：文件能解析但结构不合法时 data 为 null，哈希仍可作基线', async () => {
    const fixture = await createSkillFixture()
    const invalid = JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-25T12:00:00+08:00', materialTemplates: [], towers: 'oops' })
    await fs.writeFile(fixture.jsonPath, invalid, 'utf8')

    const snapshot = await readTowersSyncSnapshot(fixture.skillDir)
    expect(snapshot.hash).toBe(hashContent(invalid))
    expect(snapshot.updatedAt).toBe('2026-12-25T12:00:00+08:00')
    expect(snapshot.data).toBeNull()
  })

  it('文件哈希与基线不一致时返回冲突，不写任何文件', async () => {
    const fixture = await createSkillFixture()
    const next = updatedDoc('2026-12-25T13:00:00+08:00')

    const result = await saveTowerLibraryData(fixture.skillDir, {
      data: next,
      baseHash: '0'.repeat(64)
    })
    expect(result.code).toBe('conflict')
    if (result.code !== 'conflict') return
    expect(result.currentHash).toBe(fixture.baseHash)
    expect(result.currentUpdatedAt).toBe('2026-12-25T12:21:30+08:00')
    expect(result.currentData).toEqual(makeDoc())
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(fixture.originalJson)
    expect(await fs.readFile(fixture.jsPath, 'utf8')).toBe(fixture.originalJs)
    await expect(fs.access(fixture.backupDir)).rejects.toThrow()
  })

  it('非法数据被拒绝，原文件与目录保持不动', async () => {
    const fixture = await createSkillFixture()
    const bad = updatedDoc('2026-12-25T13:00:00+08:00')
    bad.towers[0].materials[0].qtyPerTower = -5

    await expect(
      saveTowerLibraryData(fixture.skillDir, { data: bad, baseHash: fixture.baseHash })
    ).rejects.toThrow(/数据校验未通过/)
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(fixture.originalJson)
    expect(await fs.readFile(fixture.jsPath, 'utf8')).toBe(fixture.originalJs)
    await expect(fs.access(fixture.backupDir)).rejects.toThrow()
  })

  it('baseHash 缺失或格式不对直接拒绝', async () => {
    const fixture = await createSkillFixture()
    await expect(
      saveTowerLibraryData(fixture.skillDir, { data: makeDoc(), baseHash: 'abc' })
    ).rejects.toThrow(/基线哈希/)
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(fixture.originalJson)
  })

  it('现有 towers.json 不是合法 JSON 时停止写入', async () => {
    const fixture = await createSkillFixture()
    await fs.writeFile(fixture.jsonPath, '{broken', 'utf8')
    await expect(
      saveTowerLibraryData(fixture.skillDir, { data: makeDoc(), baseHash: hashContent('{broken') })
    ).rejects.toThrow(/不是合法 JSON/)
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe('{broken')
    expect(await fs.readFile(fixture.jsPath, 'utf8')).toBe(fixture.originalJs)
  })

  it('连续两次保存自动排队：第二次基于旧基线返回冲突', async () => {
    const fixture = await createSkillFixture()
    const first = updatedDoc('2026-12-25T13:00:00+08:00', 'KBL-200T')
    const second = updatedDoc('2026-12-25T13:05:00+08:00', 'KBL-300T')

    const [r1, r2] = await Promise.all([
      saveTowerLibraryData(fixture.skillDir, { data: first, baseHash: fixture.baseHash }),
      saveTowerLibraryData(fixture.skillDir, { data: second, baseHash: fixture.baseHash })
    ])
    expect(r1.code).toBe('saved')
    expect(r2.code).toBe('conflict')
    if (r1.code !== 'saved' || r2.code !== 'conflict') return
    expect(r2.currentHash).toBe(r1.hash)
    expect(r2.currentData?.towers[0].modelCode).toBe('KBL-200T')
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(serializeTowersJson(first))
  })

  it('备份只保留最近 20 份', async () => {
    const fixture = await createSkillFixture()
    await fs.mkdir(fixture.backupDir, { recursive: true })
    for (let i = 0; i < 25; i += 1) {
      const name = `towers-20260101-000000-${String(i).padStart(3, '0')}.json`
      await fs.writeFile(path.join(fixture.backupDir, name), '{}', 'utf8')
    }

    const result = await saveTowerLibraryData(fixture.skillDir, {
      data: updatedDoc('2026-12-25T13:00:00+08:00'),
      baseHash: fixture.baseHash
    })
    expect(result.code).toBe('saved')

    const names = await listNames(fixture.backupDir)
    expect(names).toHaveLength(TOWERS_BACKUP_KEEP)
    expect(names).not.toContain('towers-20260101-000000-000.json')
    expect(names).not.toContain('towers-20260101-000000-005.json')
    expect(names).toContain('towers-20260101-000000-006.json')
    if (result.code === 'saved') expect(names).toContain(path.basename(result.backupFile))
  })

  it('第二个文件替换失败时回滚第一个文件，两个文件保持旧版本', async () => {
    const fixture = await createSkillFixture()
    let failOnce = true
    const result = saveTowerLibraryData(
      fixture.skillDir,
      { data: updatedDoc('2026-12-25T13:00:00+08:00', 'KBL-250T'), baseHash: fixture.baseHash },
      {
        renameFile: async (from, to) => {
          if (to === fixture.jsPath && failOnce) {
            failOnce = false
            throw new Error('模拟内嵌脚本被占用')
          }
          await fs.rename(from, to)
        }
      }
    )

    await expect(result).rejects.toThrow(/已回滚 data\/towers\.json.*两个文件均为写入前旧版本/)
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(fixture.originalJson)
    expect(await fs.readFile(fixture.jsPath, 'utf8')).toBe(fixture.originalJs)
    expect(await listNames(path.join(fixture.skillDir, 'data'))).toEqual(['backups', 'towers.json'])
    expect(await listNames(path.join(fixture.skillDir, 'templates', 'data'))).toEqual(['towers-data.js'])
  })

  it('回滚也失败时明确报告两个文件各自的实际状态，绝不报成功', async () => {
    const fixture = await createSkillFixture()
    const next = updatedDoc('2026-12-25T13:00:00+08:00', 'KBL-250T')
    const newJsonText = serializeTowersJson(next)
    let jsonRenames = 0

    let caught: Error | null = null
    try {
      await saveTowerLibraryData(
        fixture.skillDir,
        { data: next, baseHash: fixture.baseHash },
        {
          renameFile: async (from, to) => {
            if (to === fixture.jsPath) throw new Error('模拟内嵌脚本替换失败')
            if (to === fixture.jsonPath) {
              jsonRenames += 1
              if (jsonRenames >= 2) throw new Error('模拟回滚失败')
            }
            await fs.rename(from, to)
          }
        }
      )
    } catch (error) {
      caught = error as Error
    }

    expect(caught).not.toBeNull()
    const message = caught?.message ?? ''
    expect(message).toMatch(/回滚未确认成功/)
    expect(message).toContain('data/towers.json 当前为新版本')
    expect(message).toContain('templates/data/towers-data.js 当前为旧版本')
    expect(message).toContain(hashContent(newJsonText).slice(0, 12))
    expect(message).toContain(hashContent(fixture.originalJs).slice(0, 12))

    // 实际磁盘状态与错误里写的一致：json 已是新版本，js 仍是旧版本
    expect(await fs.readFile(fixture.jsonPath, 'utf8')).toBe(newJsonText)
    expect(await fs.readFile(fixture.jsPath, 'utf8')).toBe(fixture.originalJs)
    expect(await listNames(path.join(fixture.skillDir, 'data'))).toEqual(['backups', 'towers.json'])
    expect(await listNames(path.join(fixture.skillDir, 'templates', 'data'))).toEqual(['towers-data.js'])
  })

  it('towers.json 指向 Skill 目录外的符号链接时拒绝写入（系统不支持建链接则跳过）', async () => {
    const fixture = await createSkillFixture()
    const outsideDir = path.join(fixture.root, 'outside')
    await fs.mkdir(outsideDir, { recursive: true })
    const outsideFile = path.join(outsideDir, 'towers.json')
    const outsideContent = serializeTowersJson(updatedDoc('2026-12-24T00:00:00+08:00', 'OUTSIDE'))
    await fs.writeFile(outsideFile, outsideContent, 'utf8')
    await fs.rm(fixture.jsonPath, { force: true })
    try {
      await fs.symlink(outsideFile, fixture.jsonPath)
    } catch {
      return
    }

    await expect(
      saveTowerLibraryData(fixture.skillDir, {
        data: updatedDoc('2026-12-25T13:00:00+08:00'),
        baseHash: hashContent(outsideContent)
      })
    ).rejects.toThrow(/指向 Skill 目录之外/)
    expect(await fs.readFile(outsideFile, 'utf8')).toBe(outsideContent)
  })
})