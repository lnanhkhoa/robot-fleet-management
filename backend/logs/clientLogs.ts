import { z } from 'zod'
import { mongo } from 'mongoose'
import { models } from '../database/index'
import type { ClientLogLineData } from '../database/models/ClientLogLine'

/** Upper bound for one `POST /api/logs` request body, per the assignment. */
export const MAX_LOG_PAYLOAD_BYTES = 64 * 1024

export const LogBatchSchema = z.object({
  connectionId: z.string().min(1).max(64),
  sourceId: z.uuid(),
  startedAt: z.number().int().nonnegative(),
  isDevMode: z.boolean(),
  startIndex: z.number().int().nonnegative(),
  lines: z.array(z.string().max(4096)).min(1)
})

export type LogBatch = z.output<typeof LogBatchSchema>

/** LogController's line format: `[<start ISO>|<end ISO>] <connectionId> - <STATUS> <STATUS> ...`. */
const LINE_PATTERN = /^\[([^|\]]+)\|([^\]]+)\] (\S+) - (.*)$/

type ParsedLine = Pick<ClientLogLineData, 'start' | 'end' | 'statuses' | 'raw'>

/**
 * Parses one line. `raw` is set only when the parsed fields do not rebuild the line exactly
 * (unexpected format, different connection id), so every line can always be reproduced.
 */
export const parseLogLine = (line: string, connectionId: string): ParsedLine => {
  const match = LINE_PATTERN.exec(line)
  if (!match) return { start: null, end: null, statuses: [], raw: line }

  const start = new Date(match[1])
  const end = new Date(match[2])
  const statuses = match[4].split(' ').filter(Boolean)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { start: null, end: null, statuses, raw: line }
  }

  const rebuilt = `[${start.toISOString()}|${end.toISOString()}] ${connectionId} - ${statuses.join(' ')}`
  return rebuilt === line ? { start, end, statuses } : { start, end, statuses, raw: line }
}

/** Rebuilds the original line from a stored document. */
export const formatLogLine = ({ connectionId, start, end, statuses, raw }: ClientLogLineData): string =>
  raw ?? `[${start!.toISOString()}|${end!.toISOString()}] ${connectionId} - ${statuses.join(' ')}`

/**
 * Stores each line of the chunk as its own document. Lines already stored (a retried or
 * overlapping chunk) are skipped by the unique (sourceId, index) index, so afterwards every line
 * of the chunk is stored exactly once and `stored` is always the chunk's line count.
 */
export const storeLogBatch = async (batch: LogBatch): Promise<{ stored: number; inserted: number }> => {
  const receivedAt = new Date()
  const sourceStartedAt = new Date(batch.startedAt)
  const documents: ClientLogLineData[] = batch.lines.map((line, offset) => ({
    connectionId: batch.connectionId,
    sourceId: batch.sourceId,
    index: batch.startIndex + offset,
    ...parseLogLine(line, batch.connectionId),
    isDevMode: batch.isDevMode,
    sourceStartedAt,
    receivedAt
  }))

  try {
    const result = await models.ClientLogLine.collection.insertMany(documents, { ordered: false })
    return { stored: documents.length, inserted: result.insertedCount }
  } catch (error) {
    // With `ordered: false` every other line is still inserted; only duplicates may fail.
    if (error instanceof mongo.MongoBulkWriteError) {
      const writeErrors = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors]
      if (writeErrors.every((writeError) => writeError.code === 11000)) {
        return { stored: documents.length, inserted: error.result.insertedCount }
      }
    }
    throw error
  }
}
