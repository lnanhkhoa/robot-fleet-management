/** A stored LogController line, as returned by `GET /api/logs/lines`. */
export interface LogLine {
  id: string
  connectionId: string
  sourceId: string
  /** Position of the line in its LogController's stream. */
  index: number
  /** The line's `[start|end]` interval; null when the line could not be parsed. */
  start: string | null
  end: string | null
  statuses: string[]
  /** The original line, present only when it does not match LogController's format. */
  raw?: string
}

export interface LogLinePage {
  items: LogLine[]
  total: number
  page: number
  pageSize: number
}

/** `GET /api/logs/statuses`: lines in the window and how many carry each status, most frequent first. */
export interface LogStatusSummary {
  total: number
  statuses: { status: string; count: number }[]
}
