import { AppError } from '@main/utils/result'

/** 一次在线模型调用需要的连接信息：明文密钥只在主进程内使用 */
export interface AiEndpoint {
  baseUrl: string
  apiKey: string
  model: string
  timeoutSec: number
}

/** 兼容多模态：文本片段或图片片段（OpenAI 兼容接口的 content parts） */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface ChatMessage {
  role: 'system' | 'user'
  content: string | ChatContentPart[]
}

interface ChatResponse {
  choices?: { message?: { content?: unknown } }[]
  error?: { message?: unknown }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/**
 * AI 接口地址安全校验（TASK-05）：
 * - 默认必须 https://；只有本机回环地址（localhost / 127.0.0.1 / [::1]）允许 http:// 方便本地调试；
 * - 拒绝带用户名/密码（userinfo）的地址，避免把凭据写进 URL 或日志；
 * - 拒绝 query/hash，防止拼接 /chat/completions 时被注入参数。
 */
export function validateAiBaseUrl(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new AppError('接口地址格式不正确，请填写完整地址，例如 https://api.example.com/v1')
  }
  if (url.username || url.password) {
    throw new AppError('接口地址不能包含用户名或密码，请把 API Key 单独填写在密钥栏')
  }
  if (url.search || url.hash) {
    throw new AppError('接口地址不要带 ? 参数或 # 片段，只填基础地址（通常以 /v1 结尾）')
  }
  if (url.protocol === 'https:') {
    // 允许任意 https 地址
  } else if (url.protocol === 'http:') {
    const host = url.hostname.toLowerCase()
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new AppError('接口地址必须使用 https://；只有本机地址（localhost / 127.0.0.1）允许使用 http://')
    }
  } else {
    throw new AppError('接口地址只支持 https://（本机调试允许 http://localhost 或 http://127.0.0.1）')
  }
  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.protocol}//${url.host}${pathname}`
}

function completionsUrl(baseUrl: string): string {
  const normalized = validateAiBaseUrl(baseUrl)
  if (!normalized) throw new AppError('在线识别接口地址为空，请到设置页填写')
  const url = new URL(normalized)
  const pathname = url.pathname.replace(/\/+$/, '')
  url.pathname = /\/chat\/completions$/.test(pathname) ? pathname : `${pathname}/chat/completions`
  // 拼接后再次确认协议/凭据未变
  validateAiBaseUrl(`${url.protocol}//${url.host}${url.pathname}`)
  return url.toString()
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

/** 任何要展示给界面/日志的文本都不能包含明文 API Key */
export function redactSecret(text: string, secret: string): string {
  if (!secret) return text
  return text.split(secret).join('***')
}

export async function chat(endpoint: AiEndpoint, messages: ChatMessage[], maxTokens = 1200): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(5, endpoint.timeoutSec) * 1000)
  let response: Response
  try {
    const target = completionsUrl(endpoint.baseUrl)
    const init: RequestInit & { cache?: 'no-store' } = {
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
      // 不跟随重定向：防止被重定向到明文 HTTP 或非预期主机，把密钥带出去
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal
    }
    response = await fetch(target, init)
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AppError(`在线识别超时（${endpoint.timeoutSec} 秒），可以到设置页把超时调大`)
    }
    const raw = error instanceof Error ? error.message : String(error)
    const safe = redactSecret(raw, endpoint.apiKey)
    throw new AppError(`连不上在线服务${safe ? `：${safe.slice(0, 160)}` : '，请检查网络或接口地址'}`)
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
    const safeDetail = redactSecret(detail, endpoint.apiKey).slice(0, 120)
    throw new AppError(`${httpHint(response.status)}${safeDetail ? `（${safeDetail}）` : ''}`)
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