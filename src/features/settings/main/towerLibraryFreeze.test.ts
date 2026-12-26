import { describe, expect, it } from 'vitest'
import { rejectTowerLibrarySave, TOWER_LIBRARY_SAVE_FROZEN_MESSAGE } from './towerLibraryFreeze'

describe('Skill 写回冻结', () => {
  it('写回一律拒绝并给出明确原因（数据库唯一权威源、Skill 只读）', () => {
    expect(() => rejectTowerLibrarySave()).toThrow(TOWER_LIBRARY_SAVE_FROZEN_MESSAGE)
    expect(TOWER_LIBRARY_SAVE_FROZEN_MESSAGE).toContain('数据库为唯一权威源')
    expect(TOWER_LIBRARY_SAVE_FROZEN_MESSAGE).toContain('Skill 只读')
  })
})
