'use client'

import { useEffect } from 'react'
import { useOutboxStore } from '../utils/logOutbox'
import { LOG_PERSIST_INTERVAL_MS, persistLogs, scheduleFlushes } from '../utils/logShipper'

/**
 * Runs log shipping while mounted (mount it once, app-wide): moves LogController buffers to
 * IndexedDB every second and when the page is hidden or closed, and flushes the IndexedDB
 * outbox to `POST /api/logs` periodically. Starts once the database is open.
 *
 * `useIndexedDB` re-renders its component on every read and write, so mount this in a component
 * that renders nothing.
 */
export function useLogShipping(): void {
  const { loading, getItem, setItem, removeItem, getAllKeys } = useOutboxStore()

  useEffect(() => {
    if (loading) return
    const store = { getItem, setItem, removeItem, getAllKeys }

    const persistTimer = window.setInterval(() => void persistLogs(store), LOG_PERSIST_INTERVAL_MS)
    // `pagehide` covers closing and navigating away; `visibilitychange` covers mobile tab kills.
    const persistNow = () => void persistLogs(store)
    const persistIfHidden = () => {
      if (document.visibilityState === 'hidden') void persistLogs(store)
    }
    window.addEventListener('pagehide', persistNow)
    document.addEventListener('visibilitychange', persistIfHidden)
    const stopFlushes = scheduleFlushes(store)

    return () => {
      window.clearInterval(persistTimer)
      window.removeEventListener('pagehide', persistNow)
      document.removeEventListener('visibilitychange', persistIfHidden)
      stopFlushes()
    }
  }, [loading, getItem, setItem, removeItem, getAllKeys])
}
