import { useCallback, useEffect, useState } from 'react'
import type { Result } from '@shared/result'

export interface ApiDataState<T> {
  data: T
  setData: (next: T) => void
  loading: boolean
  error: string | null
  reload: () => void
}

/** 页面读取数据统一处理：加载骨架、错误重试、重新加载 */
export function useApiData<T>(loader: () => Promise<Result<T>>, initial: T, deps: unknown[] = []): ApiDataState<T> {
  const [data, setData] = useState<T>(initial)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    loader()
      .then((response) => {
        if (cancelled) return
        if (response.ok) {
          setData(response.data)
          setError(null)
        } else {
          setError(response.error)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '读取失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    }, [tick, ...deps])

  return { data, setData, loading, error, reload }
}

/** 解包 IPC 结果；失败直接抛错，由调用方 toastError */
export async function unwrap<T>(promise: Promise<Result<T>>, fallback = '操作失败'): Promise<T> {
  const response = await promise
  if (!response.ok) throw new Error(response.error || fallback)
  return response.data
}