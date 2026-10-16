import { z } from 'zod'
import type { Types } from 'mongoose'
import { models } from '../database/index'
import type { ClientLogLineData } from '../database/models/ClientLogLine'

/** Widest time window one query may cover; status counts read every line in it. */
export const MAX_LOG_WINDOW_MS = 24 * 60 * 60 * 1000

const isoDate = z.iso.datetime({ offset: true }).transform((value) => new Date(value))

const windowShape = {
  from: isoDate,
  to: isoDate,
  connectionId: z.string().min(1).max(64).optional()
}

const checkWindow = ({ from, to }: { from: Date; to: Date }, ctx: z.RefinementCtx) => {
  if (to <= from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'must be after from' })
  else if (to.getTime() - from.getTime() > MAX_LOG_WINDOW_MS) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'window must not exceed 24 hours' })
  }
}

export const LogStatusQuerySchema = z.object(windowShape).superRefine(checkWindow)

export const LogLinesQuerySchema = z
  .object({
    ...windowShape,
    status: z
      .string()
      .regex(/^[A-Z0-9_]{1,64}$/)
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50)
  })
  .superRefine(checkWindow)

type WindowQuery = z.output<typeof LogStatusQuerySchema>
type LinesQuery = z.output<typeof LogLinesQuerySchema>

const toFilter = ({ from, to, connectionId, status }: WindowQuery & { status?: string }) => ({
  start: { $gte: from, $lt: to },
  ...(connectionId && { connectionId }),
  ...(status && { statuses: status })
})

/** A stored line as returned by `GET /api/logs/lines`. */
export type LogLineDto = Omit<ClientLogLineData, 'isDevMode' | 'sourceStartedAt' | 'receivedAt'> & { id: string }

export interface LogLinePage {
  items: LogLineDto[]
  total: number
  page: number
  pageSize: number
}

/** Lines whose interval starts in the window, newest first; optionally one browser and one status. */
export const listLogLines = async (query: LinesQuery): Promise<LogLinePage> => {
  const filter = toFilter(query)
  const [docs, total] = await Promise.all([
    models.ClientLogLine.find(filter, { isDevMode: 0, sourceStartedAt: 0, receivedAt: 0 })
      // Served by the { start } / { connectionId, start } indexes, so no in-memory sort.
      .sort({ start: -1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .lean<(LogLineDto & { _id: Types.ObjectId })[]>(),
    models.ClientLogLine.countDocuments(filter)
  ])
  const items = docs.map(({ _id, ...line }) => ({ ...line, id: _id.toString() }))
  return { items, total, page: query.page, pageSize: query.pageSize }
}

export interface LogStatusSummary {
  /** Lines in the window. */
  total: number
  /** How many of those lines carry each status, most frequent first. */
  statuses: { status: string; count: number }[]
}

export const countLogStatuses = async (query: WindowQuery): Promise<LogStatusSummary> => {
  const filter = toFilter(query)
  const [total, statuses] = await Promise.all([
    models.ClientLogLine.countDocuments(filter),
    models.ClientLogLine.aggregate<{ status: string; count: number }>([
      { $match: filter },
      // A status repeated within one line counts once for that line.
      { $project: { statuses: { $setUnion: ['$statuses', []] } } },
      { $unwind: '$statuses' },
      { $group: { _id: '$statuses', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $project: { _id: 0, status: '$_id', count: 1 } }
    ])
  ])
  return { total, statuses }
}
