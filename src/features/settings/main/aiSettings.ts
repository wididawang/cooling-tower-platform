import { safeStorage } from 'electron'
import type { AiSettings, AiSettingsPatch } from '@shared/types'
import { getSetting, setSetting } from '@features/settings/main/settingsRepo'
import type { AiEndpoint } from '@features/settings/main/aiClient'
import { testConnection } from '@features/settings/main/aiClient'
import { AppError } from '@main/utils/result'

const KEY_ENABLED = 'ai.enabled'
const KEY_BASE_URL = 'ai.baseUrl'
const KEY_MODEL = 'ai.model'
const KEY_API_KEY = 'ai.apiKeyEncrypted'
const KEY_TIMEOUT = 'ai.timeoutSec'

const DEFAULT_TIMEOUT = 60

function timeoutValue(): number {
  const value = Number.parseInt(getSetting(KEY_TIMEOUT) ?? '', 10)
  return Number.isInteger(value) && value >= 5 && value <= 120 ? value : DEFAULT_TIMEOUT
}

function normalizeBaseUrl(value: string): string {
  const url = value.trim().replace(/\/+$/, '')
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) throw new AppError('接口地址要以 http:// 或 https:// 开头')
  return url
}

export function getAiSettings(): AiSettings {
  return {
    enabled: getSetting(KEY_ENABLED) === '1',
    baseUrl: getSetting(KEY_BASE_URL) ?? '',
    model: getSetting(KEY_MODEL) ?? '',
    hasKey: (getSetting(KEY_API_KEY) ?? '').length > 0,
    timeoutSec: timeoutValue()
  }
}

function decryptApiKey(): string {
  const stored = getSetting(KEY_API_KEY)
  if (!stored) return ''
  if (!safeStorage.isEncryptionAvailable()) {
    throw new AppError('Windows 凭据加密不可用，无法读取已保存的 API Key')
  }
  try {
    return safeStorage.decryptString(Buffer.from(stored, 'base64'))
  } catch {
    throw new AppError('已保存的 API Key 读不出来，请在设置页重新填一次')
  }
}

/**
 * 采购识别用的连接信息；没启用/没配置全就返回 null，让调用方回退本机识别。
 * 注意只给主进程用，不要把 apiKey 放进 getAiSettings 的返回值。
 */
export function getAiEndpoint(): AiEndpoint | null {
  const settings = getAiSettings()
  if (!settings.enabled || !settings.baseUrl.trim() || !settings.model.trim()) return null
  const apiKey = decryptApiKey()
  if (!apiKey) return null
  return {
    baseUrl: settings.baseUrl,
    apiKey,
    model: settings.model,
    timeoutSec: settings.timeoutSec
  }
}

export function updateAiSettings(patch: AiSettingsPatch): AiSettings {
  if (patch.timeoutSec !== undefined) {
    if (!Number.isInteger(patch.timeoutSec) || patch.timeoutSec < 5 || patch.timeoutSec > 120) {
      throw new AppError('超时时间需为 5 到 120 秒')
    }
  }
  const current = getAiSettings()
  const nextBaseUrl = patch.baseUrl !== undefined ? normalizeBaseUrl(patch.baseUrl) : current.baseUrl
  const nextModel = patch.model !== undefined ? patch.model.trim() : current.model
  const nextEnabled = patch.enabled ?? current.enabled
  const nextHasKey = patch.apiKey !== undefined ? patch.apiKey.trim().length > 0 : current.hasKey
  if (nextEnabled && (!nextBaseUrl || !nextModel || !nextHasKey)) {
    throw new AppError('要启用联网识别，接口地址、模型名和 API Key 都要填好')
  }

  if (patch.enabled !== undefined) setSetting(KEY_ENABLED, patch.enabled ? '1' : '0')
  setSetting(KEY_BASE_URL, nextBaseUrl)
  setSetting(KEY_MODEL, nextModel)
  if (patch.timeoutSec !== undefined) setSetting(KEY_TIMEOUT, String(patch.timeoutSec))
  if (patch.apiKey !== undefined) {
    const apiKey = patch.apiKey.trim()
    if (!apiKey) {
      setSetting(KEY_API_KEY, '')
    } else {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new AppError('Windows 凭据加密不可用，不能安全保存 API Key')
      }
      setSetting(KEY_API_KEY, safeStorage.encryptString(apiKey).toString('base64'))
    }
  }
  return getAiSettings()
}

export async function testAiSettings(): Promise<{ reply: string; latencyMs: number; model: string }> {
  const endpoint = getAiEndpoint()
  if (!endpoint) throw new AppError('在线识别还没配置好：请打开开关并填写接口地址、模型和 API Key')
  const result = await testConnection(endpoint)
  return { reply: result.reply, latencyMs: result.latencyMs, model: endpoint.model }
}
