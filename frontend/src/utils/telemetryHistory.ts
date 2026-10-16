import type { Robot, TelemetryBucket, TelemetryHistory } from '../types/robot'

type AveragedMetric = Exclude<keyof TelemetryBucket, 'time' | 'count'>

const valuesOf = (reading: Robot): Record<AveragedMetric, number> => ({
  batteryPercentage: reading.batteryPercentage,
  wifiSignalStrength: reading.wifiSignalStrength,
  temperature: reading.temperature,
  memoryUsage: reading.memoryUsage,
  chargingRatio: reading.isCharging ? 1 : 0
})

/**
 * Adds a live reading to the history: averaged into its bucket (bucketed like the server),
 * with buckets that fell out of the window dropped. Readings at or before `lastTimestamp`
 * are already counted and are ignored, so replays and out-of-order readings are harmless.
 */
export function mergeReading(history: TelemetryHistory, reading: Robot): TelemetryHistory {
  const at = Date.parse(reading.timestamp)
  if (history.lastTimestamp !== null && at <= history.lastTimestamp) return history

  const time = Math.floor(at / history.bucketMs) * history.bucketMs
  const values = valuesOf(reading)
  const last = history.buckets.at(-1)

  let buckets: TelemetryBucket[]
  if (last && last.time === time) {
    const count = last.count + 1
    const averaged = { ...last, count }
    for (const metric of Object.keys(values) as AveragedMetric[]) {
      averaged[metric] = last[metric] + (values[metric] - last[metric]) / count
    }
    buckets = [...history.buckets.slice(0, -1), averaged]
  } else {
    buckets = [...history.buckets, { time, count: 1, ...values }]
  }

  const to = Math.max(history.to, at)
  const firstKept = buckets.findIndex((bucket) => bucket.time + history.bucketMs > to - history.windowMs)
  return {
    ...history,
    to,
    lastTimestamp: at,
    buckets: firstKept <= 0 ? buckets : buckets.slice(firstKept)
  }
}
