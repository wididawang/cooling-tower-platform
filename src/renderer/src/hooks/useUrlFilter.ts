import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

/**
 * 列表筛选条件 ↔ URL 参数（hash 路由里的 query）。
 * 纯解析函数单独导出，方便单测；所有写入都用 replace，避免刷屏录入把浏览器历史塞满。
 */
export const URL_FILTER_DEBOUNCE_MS = 220
export const URL_TEXT_MAX_LENGTH = 120

/** 枚举参数：值不在白名单内就回退 fallback（默认 all），手改 URL 不会进入奇怪状态 */
export function parseEnumParam<T extends string>(raw: string | null | undefined, allowed: readonly T[], fallback: T): T {
  if (!raw) return fallback
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback
}

/** 文本参数：去首尾空白、超长截断 */
export function parseTextParam(raw: string | null | undefined, maxLength: number = URL_TEXT_MAX_LENGTH): string {
  if (!raw) return ''
  return raw.trim().slice(0, maxLength)
}

/** 生成新的参数对象：保留其它参数，只增删当前 key */
export function withParam(prev: URLSearchParams, key: string, value: string, fallbackValue = ''): URLSearchParams {
  const next = new URLSearchParams(prev)
  if (!value || value === fallbackValue) next.delete(key)
  else next.set(key, value)
  return next
}

/** 枚举参数（带旧参数兼容）：新 key 优先，不存在时读 legacyKey，用于把旧链接 (如裸 tab) 平滑迁到 as.tab */
export function parseEnumParamWithLegacy<T extends string>(
  params: { get(name: string): string | null },
  key: string,
  allowed: readonly T[],
  fallback: T,
  legacyKey?: string
): T {
  const raw = params.get(key) ?? (legacyKey ? params.get(legacyKey) : null)
  return parseEnumParam(raw, allowed, fallback)
}

/** 生成新的参数对象：写入新 key 时顺手删掉旧兼容参数 */
export function withLegacyParam(prev: URLSearchParams, key: string, value: string, fallbackValue = '', legacyKey?: string): URLSearchParams {
  const next = withParam(prev, key, value, fallbackValue)
  if (legacyKey) next.delete(legacyKey)
  return next
}

/** 枚举型筛选（状态、tab 等）：立即写入 URL，非法值拒绝；legacyKey 用于兼容旧链接里的裸参数 */
export function useUrlEnumFilter<T extends string>(key: string, allowed: readonly T[], fallback: T, legacyKey?: string): [T, (value: T) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const value = parseEnumParamWithLegacy(searchParams, key, allowed, fallback, legacyKey)
  const update = useCallback(
    (next: T) => {
      const safe = (allowed as readonly string[]).includes(next) ? next : fallback
      setSearchParams((prev) => withLegacyParam(prev, key, safe, fallback, legacyKey), { replace: true })
    },
    [allowed, fallback, key, legacyKey, setSearchParams]
  )
  return [value, update]
}

/** 普通字符串筛选（下拉选设备/项目等）：立即写入 URL，空串等于没选 */
export function useUrlStringFilter(key: string, maxLength: number = 80): [string, (value: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const value = parseTextParam(searchParams.get(key), maxLength)
  const update = useCallback(
    (next: string) => {
      const clean = parseTextParam(next, maxLength)
      setSearchParams((prev) => withParam(prev, key, clean), { replace: true })
    },
    [key, maxLength, setSearchParams]
  )
  return [value, update]
}

/** 输入框关键字筛选：本地状态即时响应，停顿 delay 毫秒后才写 URL；外部改了 URL（返回/前进）会同步回来 */
export function useUrlTextFilter(
  key: string,
  options: { maxLength?: number; delay?: number } = {}
): [string, (value: string) => void] {
  const { maxLength = URL_TEXT_MAX_LENGTH, delay = URL_FILTER_DEBOUNCE_MS } = options
  const [searchParams, setSearchParams] = useSearchParams()
  const urlValue = parseTextParam(searchParams.get(key), maxLength)
  const [value, setValue] = useState(urlValue)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastUrlRef = useRef(urlValue)

  useEffect(() => {
    if (urlValue === lastUrlRef.current) return
    lastUrlRef.current = urlValue
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setValue(urlValue)
  }, [urlValue])

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    []
  )

  const update = useCallback(
    (next: string) => {
      const clean = next.slice(0, maxLength)
      setValue(clean)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        lastUrlRef.current = clean.trim()
        setSearchParams((prev) => withParam(prev, key, clean.trim()), { replace: true })
      }, delay)
    },
    [delay, key, maxLength, setSearchParams]
  )
  return [value, update]
}