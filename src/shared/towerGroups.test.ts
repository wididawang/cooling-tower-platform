import { describe, expect, it } from 'vitest'
import { inferTowerGroups, sanitizeTowerGroups } from './towerGroups'

describe('塔型分组', () => {
  it('闭式塔排在开式塔前面，型号按前缀归类', () => {
    expect(inferTowerGroups(['KEDB-250T', 'KBL-100T', '200K'])).toEqual([
      { kind: 'closed', label: '闭式塔', models: ['KBL-100T'] },
      { kind: 'open', label: '开式塔', models: ['KEDB-250T'] },
      { kind: 'other', label: '其他塔型', models: ['200K'] }
    ])
  })

  it('保存时去掉空窗口并去重型号', () => {
    expect(
      sanitizeTowerGroups([
        { kind: 'closed', label: '闭式塔', models: ['KBL-100T', 'KBL-100T'] },
        { kind: 'open', label: '开式塔', models: [''] }
      ])
    ).toEqual([{ kind: 'closed', label: '闭式塔', models: ['KBL-100T'] }])
  })
})
