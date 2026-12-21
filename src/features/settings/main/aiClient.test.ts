import { afterEach, describe, expect, it, vi } from 'vitest'
import { chat, redactSecret, validateAiBaseUrl } from '@features/settings/main/aiClient'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('TASK-05 AI 接口地址限制', () => {
  it('远端 HTTP 拒绝；远端 HTTPS 通过；本机 loopback HTTP 通过', () => {
    expect(() => validateAiBaseUrl('http://api.example.com/v1')).toThrow(/https:\/\//)
    expect(validateAiBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1')
    expect(validateAiBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1')
    expect(validateAiBaseUrl('http://127.0.0.1:8080/v1')).toBe('http://127.0.0.1:8080/v1')
    expect(validateAiBaseUrl('http://[::1]:8080/v1')).toBe('http://[::1]:8080/v1')
    expect(() => validateAiBaseUrl('http://192.168.1.10/v1')).toThrow(/https:\/\//)
    expect(() => validateAiBaseUrl('ftp://api.example.com/v1')).toThrow(/只支持/)
  })

  it('拒绝 userinfo 与 query/hash，避免密钥写进地址', () => {
    expect(() => validateAiBaseUrl('https://user:pass@api.example.com/v1')).toThrow(/用户名或密码/)
    expect(() => validateAiBaseUrl('https://api.example.com/v1?key=abc')).toThrow(/不要带/)
    expect(() => validateAiBaseUrl('https://api.example.com/v1#x')).toThrow(/不要带/)
  })
})

describe('TASK-05 密钥不泄漏与不跟随重定向', () => {
  it('请求禁用重定向、不带凭据，且错误消息里脱敏密钥', async () => {
    const secret = 'sk-test-super-secret-key'
    let receivedInit: (RequestInit & { cache?: string }) | undefined
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      receivedInit = init
      return new Response(JSON.stringify({ error: { message: `invalid api key ${secret} rejected` } }), {
        status: 401,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    await expect(
      chat({ baseUrl: 'https://api.example.com/v1', apiKey: secret, model: 'm', timeoutSec: 5 }, [
        { role: 'user', content: 'hi' }
      ])
    ).rejects.toSatisfy((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      return message.includes('密钥无效') && !message.includes(secret) && message.includes('***')
    })

    expect(receivedInit?.redirect).toBe('error')
    expect(receivedInit?.credentials).toBe('omit')
    expect(String((receivedInit?.headers as Record<string, string>)?.Authorization ?? '')).toContain(secret)
  })

  it('网络异常信息里带密钥时同样脱敏', async () => {
    const secret = 'sk-leak-in-network-error'
    globalThis.fetch = vi.fn(async () => {
      throw new Error(`connect failed Authorization: Bearer ${secret}`)
    }) as unknown as typeof fetch
    await expect(
      chat({ baseUrl: 'https://api.example.com/v1', apiKey: secret, model: 'm', timeoutSec: 5 }, [
        { role: 'user', content: 'hi' }
      ])
    ).rejects.toSatisfy((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      return !message.includes(secret)
    })
    expect(redactSecret(`x ${secret} y`, secret)).toBe('x *** y')
  })
})