import { describe, expect, it } from 'vitest'
import { CHANGELOG, FAQ_ITEMS, GLOSSARY, HELP_TOPICS, MODULE_GUIDES, getHelpTopic, helpKeyForPath } from './helpContent'

describe('帮助中心内容', () => {
  it('每个页面主题都有唯一的 key 和 route', () => {
    const keys = HELP_TOPICS.map((item) => item.key)
    const routes = HELP_TOPICS.map((item) => item.route)
    expect(new Set(keys).size).toBe(keys.length)
    expect(new Set(routes).size).toBe(routes.length)
  })

  it('侧栏已有页面都能映射到帮助主题', () => {
    const routes = [
      '/',
      '/tasks',
      '/calendar',
      '/inbox',
      '/projects',
      '/library',
      '/products',
      '/bom',
      '/unit-materials',
      '/inventory',
      '/workspace',
      '/design',
      '/parts',
      '/cut-batches',
      '/assembly',
      '/settings',
      '/help'
    ]
    for (const route of routes) {
      expect(getHelpTopic(helpKeyForPath(route))?.route).toBe(route)
    }
    expect(helpKeyForPath('/projects/abc-123')).toBe('project-detail')
    expect(helpKeyForPath('/unknown-page')).toBe('home')
  })

  it('页面主题的用途、步骤与注意事项都不为空', () => {
    for (const topic of HELP_TOPICS) {
      expect(topic.purpose.length).toBeGreaterThan(0)
      expect(topic.steps.length).toBeGreaterThan(0)
      expect(topic.notes.length).toBeGreaterThan(0)
    }
  })

  it('已开放模块有真实路由和帮助说明，规划中模块明确写明前置条件', () => {
    for (const module of MODULE_GUIDES) {
      if (module.status === 'available') {
        expect(module.route).toBeTruthy()
        expect(getHelpTopic(helpKeyForPath(module.route ?? '/'))).not.toBeNull()
      } else {
        expect(module.route).toBeNull()
        expect(module.precondition?.length).toBeGreaterThan(0)
      }
    }
  })

  it('术语表、FAQ 与更新日志都有真实内容', () => {
    expect(GLOSSARY.length).toBeGreaterThan(0)
    expect(FAQ_ITEMS.length).toBeGreaterThan(0)
    expect(CHANGELOG.some((item) => item.version === '0.9.0')).toBe(true)
    expect(CHANGELOG.some((item) => item.version === '0.8.0')).toBe(true)
  })
})