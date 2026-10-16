'use client'

/**
 * `useIndexedDB` from usehooks.io (https://www.usehooks.io/docs/use-indexed-db), with fixes:
 * - `loading` starts `true`, so callers can wait for the open database (operations throw before it);
 * - cleanup closes the connection this effect opened (upstream closes the first render's `db`,
 *   which is always `null`, so connections leaked);
 * - the five operations share one request helper.
 */

import { useCallback, useEffect, useState } from 'react'

export interface UseIndexedDBOptions {
  version?: number
  onUpgradeNeeded?: (db: IDBDatabase, oldVersion: number, newVersion: number) => void
}

export interface UseIndexedDBReturn<T> {
  data: T | null
  error: string | null
  loading: boolean
  setItem: (key: string, value: T) => Promise<void>
  getItem: (key: string) => Promise<T | null>
  removeItem: (key: string) => Promise<void>
  clear: () => Promise<void>
  getAllKeys: () => Promise<string[]>
}

export function useIndexedDB<T = unknown>(
  databaseName: string,
  storeName: string,
  options: UseIndexedDBOptions = {}
): UseIndexedDBReturn<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [db, setDb] = useState<IDBDatabase | null>(null)

  const { version = 1, onUpgradeNeeded } = options

  // Initialize IndexedDB connection
  useEffect(() => {
    if (typeof window === 'undefined') return

    let opened: IDBDatabase | null = null
    let closed = false

    try {
      const request = indexedDB.open(databaseName, version)

      request.onerror = () => {
        setError(`Failed to open database: ${request.error?.message}`)
        setLoading(false)
      }

      request.onsuccess = () => {
        if (closed) {
          request.result.close()
          return
        }
        opened = request.result
        setDb(request.result)
        setLoading(false)
      }

      request.onupgradeneeded = (event) => {
        const database = request.result
        const oldVersion = event.oldVersion
        const newVersion = event.newVersion || version

        // Create object store if it doesn't exist
        if (!database.objectStoreNames.contains(storeName)) {
          database.createObjectStore(storeName)
        }

        // Call custom upgrade handler if provided
        if (onUpgradeNeeded) {
          onUpgradeNeeded(database, oldVersion, newVersion)
        }
      }
    } catch (err) {
      // `open` throws synchronously (e.g. SecurityError); report it after the effect body, since
      // setState inside it cascades renders.
      queueMicrotask(() => {
        setError(`IndexedDB initialization error: ${err}`)
        setLoading(false)
      })
    }

    return () => {
      closed = true
      opened?.close()
    }
  }, [databaseName, storeName, version, onUpgradeNeeded])

  /** Runs one request in its own transaction; a failure also lands in `error`. */
  const request = useCallback(
    <R>(mode: IDBTransactionMode, action: string, run: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> => {
      if (!db) {
        return Promise.reject(new Error('Database not initialized'))
      }

      const { promise, resolve, reject } = Promise.withResolvers<R>()
      const req = run(db.transaction([storeName], mode).objectStore(storeName))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => {
        const errorMsg = `Failed to ${action}: ${req.error?.message}`
        setError(errorMsg)
        reject(new Error(errorMsg))
      }
      return promise
    },
    [db, storeName]
  )

  // Set item in IndexedDB
  const setItem = useCallback(
    async (key: string, value: T): Promise<void> => {
      await request('readwrite', 'set item', (store) => store.put(value, key))
      setData(value)
    },
    [request]
  )

  // Get item from IndexedDB
  const getItem = useCallback(
    async (key: string): Promise<T | null> => {
      const result = ((await request('readonly', 'get item', (store) => store.get(key))) as T | undefined) ?? null
      setData(result)
      return result
    },
    [request]
  )

  // Remove item from IndexedDB
  const removeItem = useCallback(
    async (key: string): Promise<void> => {
      await request('readwrite', 'remove item', (store) => store.delete(key))
      setData(null)
    },
    [request]
  )

  // Clear all items from the store
  const clear = useCallback(async (): Promise<void> => {
    await request('readwrite', 'clear store', (store) => store.clear())
    setData(null)
  }, [request])

  // Get all keys from the store
  const getAllKeys = useCallback(
    async (): Promise<string[]> => (await request('readonly', 'get keys', (store) => store.getAllKeys())) as string[],
    [request]
  )

  return {
    data,
    error,
    loading,
    setItem,
    getItem,
    removeItem,
    clear,
    getAllKeys
  }
}
