import { describe, expect, test } from 'vitest'
import type { Robot, TelemetryHistory } from '../types/robot'
import { mergeReading } from './telemetryHistory'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const T0 = Date.parse('2026-10-16T08:00:00.000Z')

const reading = (atMs: number, values: Partial<Robot> = {}): Robot => ({
  robotId: 'R1',
  batteryPercentage: 50,
  wifiSignalStrength: -50,
  isCharging: false,
  temperature: 40,
  memoryUsage: 50,
  timestamp: new Date(atMs).toISOString(),
  ...values
})

const history = (overrides: Partial<TelemetryHistory> = {}): TelemetryHistory => ({
  robotId: 'R1',
  bucketMs: MINUTE,
  windowMs: 6 * HOUR,
  to: T0,
  lastTimestamp: T0,
  buckets: [
    {
      time: T0,
      count: 1,
      batteryPercentage: 50,
      wifiSignalStrength: -50,
      temperature: 40,
      memoryUsage: 50,
      chargingRatio: 0
    }
  ],
  ...overrides
})

describe('mergeReading', () => {
  test('averages a reading into the current minute', () => {
    const next = mergeReading(history(), reading(T0 + 30_000, { temperature: 50, isCharging: true }))
    expect(next.buckets).toHaveLength(1)
    expect(next.buckets[0]).toMatchObject({ time: T0, count: 2, temperature: 45, chargingRatio: 0.5 })
    expect(next.lastTimestamp).toBe(T0 + 30_000)
  })

  test('keeps a running average across many readings', () => {
    let current = history()
    for (const [offset, temperature] of [
      [1000, 43],
      [2000, 46],
      [3000, 51]
    ]) {
      current = mergeReading(current, reading(T0 + offset, { temperature }))
    }
    expect(current.buckets[0].count).toBe(4)
    expect(current.buckets[0].temperature).toBeCloseTo((40 + 43 + 46 + 51) / 4)
  })

  test('starts a new bucket at the minute boundary', () => {
    const next = mergeReading(history(), reading(T0 + MINUTE + 5000, { batteryPercentage: 49 }))
    expect(next.buckets.map((bucket) => [bucket.time, bucket.count])).toEqual([
      [T0, 1],
      [T0 + MINUTE, 1]
    ])
    expect(next.buckets[1].batteryPercentage).toBe(49)
  })

  test('ignores readings already counted by the server query', () => {
    const base = history({ lastTimestamp: T0 + 10_000 })
    expect(mergeReading(base, reading(T0 + 10_000))).toBe(base)
    expect(mergeReading(base, reading(T0 + 5000))).toBe(base)
  })

  test('slides the window: buckets older than 6 hours are dropped', () => {
    const next = mergeReading(history(), reading(T0 + 6 * HOUR + MINUTE))
    expect(next.to).toBe(T0 + 6 * HOUR + MINUTE)
    expect(next.buckets.map((bucket) => bucket.time)).toEqual([T0 + 6 * HOUR + MINUTE])
  })

  test('keeps a bucket that still overlaps the window', () => {
    const next = mergeReading(history(), reading(T0 + 6 * HOUR + 30_000))
    expect(next.buckets.map((bucket) => bucket.time)).toEqual([T0, T0 + 6 * HOUR])
  })

  test('merges into an empty history', () => {
    const next = mergeReading(history({ buckets: [], lastTimestamp: null }), reading(T0 + 1000))
    expect(next.buckets).toEqual([
      {
        time: T0,
        count: 1,
        batteryPercentage: 50,
        wifiSignalStrength: -50,
        temperature: 40,
        memoryUsage: 50,
        chargingRatio: 0
      }
    ])
  })

  test('does not mutate the input history', () => {
    const base = history()
    const snapshot = structuredClone(base)
    mergeReading(base, reading(T0 + 1000, { temperature: 90 }))
    expect(base).toEqual(snapshot)
  })
})
