'use client'

import { useEffect, useState } from 'react'

type FetchResult<T> = { key: string; data: T } | { key: string; error: string }

/** GETs `url` and parses JSON; a non-2xx response rejects with the body's `errors`. */
export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  const body = await response.json()
  if (!response.ok) throw new Error(body.errors?.join(', ') ?? `HTTP ${response.status}`)
  return body
}

/**
 * Loads `url` whenever it or `refreshKey` changes, aborting the previous request.
 * While a new request runs, `data` keeps the previous result so tables do not flash empty.
 */
export function useFetchJson<T>(
  url: string,
  refreshKey: string | number = 0
): { data: T | undefined; error: string | undefined; loading: boolean } {
  const key = `${refreshKey}|${url}`
  const [result, setResult] = useState<FetchResult<T> | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchJson<T>(url, controller.signal).then(
      (data) => setResult({ key, data }),
      (error: Error) => {
        if (!controller.signal.aborted) setResult({ key, error: error.message })
      }
    )
    return () => controller.abort()
  }, [url, key])

  return {
    data: result && 'data' in result ? result.data : undefined,
    error: result?.key === key && 'error' in result ? result.error : undefined,
    loading: result?.key !== key
  }
}
