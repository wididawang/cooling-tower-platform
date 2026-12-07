import { AppError } from '@main/utils/result'

/** 一次在线模型调用需要的连接信息：明文密钥只在主进程内使用 */
export interface AiEndpoint {
  baseUrl: string
  apiKey: string
  model: string
  timeoutSec: number
}

interface ChatMessage {
  role: 'system' | 'user'
  content: string
}

interface ChatResponse {
  choices?: { message?: { content?: unknown } }[]
  error?: { message?: unknown }
}

function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  return /\/chat\/completions$/.test(trimmed) ? trimmed : `${trimmed}/chat/completions`
}

/** 有些兼容接口把 content 返回成数组，这里统一拼成字符串 */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && 'text' in item) return String((item as { text: unknown }).text ?? '')
        return ''
      })
      .join('')
  }
  return ''
}

function httpHint(status: number): string {
  if (status === 401 || status === 403) return '密钥无效或没有模型权限，请检查 API Key'
  if (status === 404) return '接口地址不对，确认 Base URL（通常以 /v1 或 /api/v3 结尾）'
  if (status === 429) return '请求太频繁或额度不足，稍后再试'
  if (status >= 500) return '在线服务暂时不可用，稍后再试'
  return `在线服务返回 HTTP ${status}`
}

export async function chat(endpoint: AiEndpoint, messages: ChatMessage[], maxTokens = 1200): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(5, endpoint.timeoutSec) * 1000)
  let response: Response
  try {
    response = await fetch(completionsUrl(endpoint.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${endpoint.apiKey}`
      },
      body: JSON.stringify({
        model: endpoint.model,
        messages,
        temperature: 0.1,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: controller.signal
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AppError(`在线识别超时（${endpoint.timeoutSec} 秒），可以到设置页把超时调大`)
    }
    throw new AppError(`连不上在线服务：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    clearTimeout(timer)
  }

  const raw = await response.text()
  let parsed: ChatResponse | null = null
  try {
    parsed = JSON.parse(raw) as ChatResponse
  } catch {
    parsed = null
  }
  if (!response.ok) {
    const detail = typeof parsed?.error?.message === 'string' ? parsed.error.message : ''
    throw new AppError(`${httpHint(response.status)}${detail ? `（${detail.slice(0, 120)}）` : ''}`)
  }
  if (!parsed) throw new AppError('在线服务返回的不是 JSON，检查接口地址是否为 OpenAI 兼容接口')
  const text = contentText(parsed.choices?.[0]?.message?.content).trim()
  if (!text) throw new AppError('在线服务没有返回内容，检查模型名和接口配置')
  return text
}

/** 从模型回复里取第一个 JSON 对象：兼容 ```json 包裹和前后多一句解释 */
export function parseJsonObject(text: string): Record<string, unknown> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = fenced?.[1] ?? text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AppError('在线模型没有按 JSON 返回，换一个模型或再试一次')
  try {
    const parsed: unknown = JSON.parse(body.slice(start, end + 1))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AppError('在线模型返回的 JSON 格式不对')
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('在线模型返回的 JSON 解析失败，换一个模型或再试一次')
  }
}

export async function testConnection(endpoint: AiEndpoint): Promise<{ reply: string; latencyMs: number }> {
  const startedAt = Date.now()
  const reply = await chat(
    endpoint,
    [
      { role: 'system', content: '你是连接测试助手。' },
      { role: 'user', content: '只回复两个字：正常' }
    ],
    16
  )
  return { reply: reply.slice(0, 80), latencyMs: Date.now() - startedAt }
}
