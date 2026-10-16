import { Schema, model } from 'mongoose'

/** One LogController log line, parsed for time and status queries. */
export interface ClientLogLineData {
  /** LogController's per-browser connection id. */
  connectionId: string
  /** One LogController instance (its log buffer) for the life of a page. */
  sourceId: string
  /** Position of this line in the source's log stream. */
  index: number
  /** Start and end of the interval the line covers; null when the line could not be parsed. */
  start: Date | null
  end: Date | null
  statuses: string[]
  /** The original line, kept only when the fields above do not rebuild it exactly. */
  raw?: string
  isDevMode: boolean
  /** When the source LogController started logging. */
  sourceStartedAt: Date
  receivedAt: Date
}

const clientLogLineSchema = new Schema<ClientLogLineData>(
  {
    connectionId: { type: String, required: true },
    sourceId: { type: String, required: true },
    index: { type: Number, required: true, min: 0 },
    start: { type: Date, default: null },
    end: { type: Date, default: null },
    statuses: { type: [String], required: true },
    raw: { type: String },
    isDevMode: { type: Boolean, required: true },
    sourceStartedAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true }
  },
  {
    collection: 'client_log_lines',
    versionKey: false
  }
)

// Each line is stored once, however often its chunk is retried.
clientLogLineSchema.index({ sourceId: 1, index: 1 }, { unique: true })
// Time-range queries, across all browsers and per browser.
clientLogLineSchema.index({ start: 1 })
clientLogLineSchema.index({ connectionId: 1, start: 1 })

export const ClientLogLine = model<ClientLogLineData>('ClientLogLine', clientLogLineSchema)
