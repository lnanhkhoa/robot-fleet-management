/**
 * Durable storage for log lines that have not reached the server yet, shared by all tabs.
 *
 * One `useIndexedDB` record per LogController buffer, keyed by source ID: the source's metadata
 * and its unsent lines, `lines[0]` being line `startIndex` of the source's stream. Lines are only
 * appended at the end and acknowledged from the front.
 *
 * The hook runs each request in its own transaction, so every change is a read-modify-write
 * across two of them. All changes hold OUTBOX_LOCK so another tab's change never lands in between
 * (it would be overwritten).
 */

import { useIndexedDB, type UseIndexedDBOptions, type UseIndexedDBReturn } from '../hooks/useIndexedDB'

const DB_NAME = 'fleet-logs'
const STORE = 'outbox'
const OUTBOX_LOCK = 'log-outbox'

const DB_OPTIONS: UseIndexedDBOptions = {
  version: 2,
  // Version 1 kept sources and lines in separate stores; their unsent lines are dropped.
  onUpgradeNeeded: (db) => {
    for (const name of ['sources', 'lines']) {
      if (db.objectStoreNames.contains(name)) db.deleteObjectStore(name)
    }
  }
}

export interface OutboxSource {
  sourceId: string
  connectionId: string
  startedAt: number
  isDevMode: boolean
}

export interface OutboxRecord {
  source: OutboxSource
  /** Index of `lines[0]` in the source's stream. */
  startIndex: number
  lines: string[]
}

export type OutboxStore = Pick<UseIndexedDBReturn<OutboxRecord>, 'getItem' | 'setItem' | 'removeItem' | 'getAllKeys'>

export const useOutboxStore = () => useIndexedDB<OutboxRecord>(DB_NAME, STORE, DB_OPTIONS)

const exclusive = <T>(change: () => Promise<T>) => navigator.locks.request(OUTBOX_LOCK, change)

/** Adds lines `[startIndex, startIndex + lines.length)` of the source and refreshes its metadata. */
export const appendLines = (store: OutboxStore, { source, startIndex, lines }: OutboxRecord) =>
  exclusive(async () => {
    const record = await store.getItem(source.sourceId)
    await store.setItem(
      source.sourceId,
      record
        ? { source, startIndex: record.startIndex, lines: [...record.lines, ...lines] }
        : { source, startIndex, lines }
    )
  })

export async function listRecords(store: OutboxStore): Promise<OutboxRecord[]> {
  const records = await Promise.all((await store.getAllKeys()).map((key) => store.getItem(key)))
  return records.filter((record) => record !== null)
}

/** Deletes the source's lines before index `end`. */
export const deleteLinesBefore = (store: OutboxStore, sourceId: string, end: number) =>
  exclusive(async () => {
    const record = await store.getItem(sourceId)
    if (!record || end <= record.startIndex) return
    await store.setItem(sourceId, { ...record, startIndex: end, lines: record.lines.slice(end - record.startIndex) })
  })

/** Removes the source's record if it has no lines left (a live source re-creates it on its next append). */
export const deleteSourceIfEmpty = (store: OutboxStore, sourceId: string) =>
  exclusive(async () => {
    const record = await store.getItem(sourceId)
    if (record?.lines.length === 0) await store.removeItem(sourceId)
  })
