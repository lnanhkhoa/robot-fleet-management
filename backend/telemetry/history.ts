import { models } from '../database/index'

export const HISTORY_WINDOW_MS = 6 * 60 * 60 * 1000
/** Must equal the `$dateTrunc` unit below; the dashboard buckets live readings the same way. */
export const HISTORY_BUCKET_MS = 60 * 1000

/** Averages of one robot's readings within one bucket. */
export interface TelemetryBucket {
  /** Bucket start, epoch milliseconds. */
  time: number
  /** Readings averaged into this bucket. */
  count: number
  batteryPercentage: number
  wifiSignalStrength: number
  temperature: number
  memoryUsage: number
  /** Share of readings with `isCharging`, 0–1. */
  chargingRatio: number
}

export interface TelemetryHistory {
  robotId: string
  bucketMs: number
  windowMs: number
  /** Window end (epoch ms): the time of the query. */
  to: number
  /** Newest reading included (epoch ms); readings at or before it are already counted. */
  lastTimestamp: number | null
  buckets: TelemetryBucket[]
}

/** The robot's readings over the last 6 hours, averaged into 1-minute buckets, oldest first. */
export const loadTelemetryHistory = async (robotId: string): Promise<TelemetryHistory> => {
  const to = Date.now()
  // `lastTimestamp` comes from the same query as the buckets, so it marks exactly what they include.
  const rows = await models.RobotTelemetry.aggregate<TelemetryBucket & { lastTimestamp: Date }>([
    { $match: { robotId, timestamp: { $gte: new Date(to - HISTORY_WINDOW_MS) } } },
    {
      $group: {
        _id: { $dateTrunc: { date: '$timestamp', unit: 'minute' } },
        count: { $sum: 1 },
        batteryPercentage: { $avg: '$batteryPercentage' },
        wifiSignalStrength: { $avg: '$wifiSignalStrength' },
        temperature: { $avg: '$temperature' },
        memoryUsage: { $avg: '$memoryUsage' },
        chargingRatio: { $avg: { $cond: ['$isCharging', 1, 0] } },
        lastTimestamp: { $max: '$timestamp' }
      }
    },
    { $sort: { _id: 1 } },
    { $set: { time: { $toLong: '$_id' } } },
    { $unset: '_id' }
  ])

  let lastTimestamp: number | null = null
  const buckets = rows.map(({ lastTimestamp: bucketLast, ...bucket }) => {
    lastTimestamp = Math.max(lastTimestamp ?? -Infinity, bucketLast.getTime())
    return bucket
  })

  return { robotId, bucketMs: HISTORY_BUCKET_MS, windowMs: HISTORY_WINDOW_MS, to, lastTimestamp, buckets }
}
