import type { LogControllerProps, LogSessionContext } from './LogController'
import {
  appendLines,
  deleteLinesBefore,
  deleteSourceIfEmpty,
  listRecords,
  type OutboxRecord,
  type OutboxStore
} from './logOutbox'

type ExportLog = NonNullable<LogControllerProps['exportLog']>
type LogReader = Parameters<ExportLog>[0]

export const LOG_FLUSH_INTERVAL_MS = 30 * 60 * 1000
/** How often buffered lines move to IndexedDB: the most a closed tab can lose. */
export const LOG_PERSIST_INTERVAL_MS = 1000
/** `POST /api/logs` rejects bodies above this size. */
export const MAX_LOG_PAYLOAD_BYTES = 64 * 1024

/** Shared by all tabs, so a reopened page knows when the last flush happened. */
const LAST_FLUSH_KEY = 'log_shipper_last_flush_at'
/** Serializes flushes across tabs: two tabs must not send overlapping ranges of one source. */
const FLUSH_LOCK = 'log-shipper-flush'

interface LogSource {
  /** Identifies this LogController's buffer to the server, which de-duplicates on (sourceId, startIndex). */
  id: string
  read: LogReader
  ctx: LogSessionContext
  /** Lines already moved from the buffer to the outbox; the next one gets this index. */
  persisted: number
}

// Keyed by the buffer itself: StrictMode runs LogController's effect twice for one buffer.
const sources = new Map<string[], LogSource>()
let persisting: Promise<void> | null = null

const encoder = new TextEncoder()
const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length

/**
 * Pass as `exportLog` to every LogController. Module-level so its identity never changes:
 * LogController re-runs its effect, and starts another never-cleared interval, whenever it does.
 */
export const exportLog: ExportLog = (read, ctx) => {
  if (sources.has(ctx.sink.entries)) return
  sources.set(ctx.sink.entries, { id: crypto.randomUUID(), read, ctx, persisted: 0 })
}

const persistOnce = async (store: OutboxStore) => {
  const pending = [...sources.values()]
    .map((source) => ({ source, lines: source.ctx.sink.entries.slice() }))
    .filter(({ lines }) => lines.length > 0)

  // Each source leaves its buffer once its own write has landed. Waits for every write, so the
  // next persist never re-sends lines still being written.
  const results = await Promise.allSettled(
    pending.map(async ({ source, lines }) => {
      await appendLines(store, {
        source: {
          sourceId: source.id,
          connectionId: source.ctx.connectionId,
          startedAt: source.ctx.startedAt,
          isDevMode: source.read().isDevMode
        },
        startIndex: source.persisted,
        lines
      })
      // LogController only appends, so the first `lines.length` entries are exactly the persisted ones.
      source.ctx.sink.entries.splice(0, lines.length)
      source.persisted += lines.length
    })
  )
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
}

/** Moves every LogController's buffered lines to the IndexedDB outbox; on failure they stay buffered. */
export function persistLogs(store: OutboxStore): Promise<void> {
  persisting ??= persistOnce(store)
    .catch((error) => console.error('Failed to persist logs:', error))
    .finally(() => {
      persisting = null
    })
  return persisting
}

/** Number of lines from `start` (at least one) whose request body stays within the limit. */
const chunkSize = (envelope: object, lines: readonly string[], start: number): number => {
  // Worst-case envelope size: the longest start index and `"isDevMode":false`.
  let size = jsonBytes({ ...envelope, isDevMode: false, startIndex: Number.MAX_SAFE_INTEGER, lines: [] })
  let count = 0
  while (start + count < lines.length) {
    size += jsonBytes(lines[start + count]) + (count > 0 ? 1 : 0)
    if (size > MAX_LOG_PAYLOAD_BYTES && count > 0) break
    count++
  }
  return count
}

/** Sends one source's outbox lines in order; each acknowledged range is deleted right away. */
const shipSource = async (store: OutboxStore, { source: { sourceId, ...meta }, startIndex, lines }: OutboxRecord) => {
  const envelope = { ...meta, sourceId }

  let offset = 0
  while (offset < lines.length) {
    const batch = lines.slice(offset, offset + chunkSize(envelope, lines, offset))
    const from = startIndex + offset
    const response = await fetch('/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...envelope, startIndex: from, lines: batch })
    })
    if (!response.ok) throw new Error(`POST /api/logs failed: HTTP ${response.status}`)
    // The server stores lines individually (duplicates skipped), so `stored` covers the whole batch;
    // only lines it confirms leave the outbox.
    const { stored } = (await response.json()) as { stored: unknown }
    if (typeof stored !== 'number' || !Number.isInteger(stored) || stored < 1 || stored > batch.length) {
      throw new Error(`POST /api/logs returned an invalid stored count: ${stored}`)
    }
    await deleteLinesBefore(store, sourceId, from + stored)
    offset += stored
  }
}

/**
 * Ships everything in the outbox, including lines left by closed tabs. A source that fails keeps
 * its remaining lines for the next flush; emptied source records are removed (a live source
 * re-creates its record on its next persist).
 */
async function flushOutbox(store: OutboxStore): Promise<void> {
  await persistLogs(store)
  for (const record of await listRecords(store)) {
    try {
      await shipSource(store, record)
      await deleteSourceIfEmpty(store, record.source.sourceId)
    } catch (error) {
      console.error('Failed to ship logs:', error)
    }
  }
}

const lastFlushAt = () => Number(localStorage.getItem(LAST_FLUSH_KEY)) || null

/**
 * Flushes the outbox every 30 minutes, measured from the last flush by any tab, so a page
 * reopened after the deadline ships the previous session's lines right away.
 * Returns the function that stops scheduling.
 */
export function scheduleFlushes(store: OutboxStore): () => void {
  let timer: number | undefined
  let stopped = false

  const run = async () => {
    try {
      await navigator.locks.request(FLUSH_LOCK, async () => {
        const last = lastFlushAt()
        // Another tab flushed while this one waited.
        if (last !== null && Date.now() < last + LOG_FLUSH_INTERVAL_MS) return
        localStorage.setItem(LAST_FLUSH_KEY, String(Date.now()))
        await flushOutbox(store)
      })
    } finally {
      plan()
    }
  }

  const plan = () => {
    if (stopped) return
    let last = lastFlushAt()
    if (last === null) {
      last = Date.now()
      localStorage.setItem(LAST_FLUSH_KEY, String(last))
    }
    timer = window.setTimeout(() => void run(), Math.max(0, last + LOG_FLUSH_INTERVAL_MS - Date.now()))
  }

  plan()
  return () => {
    stopped = true
    window.clearTimeout(timer)
  }
}
