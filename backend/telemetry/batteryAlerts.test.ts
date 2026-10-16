import { beforeEach, describe, expect, test, vi } from 'vitest'
import { BatteryAlertMonitor } from './batteryAlerts'
import type { RobotTelemetry } from './validate'

/**
 * In-memory stand-ins for the two collections the monitor touches. `battery_alerts` enforces the
 * unique (robotId, type, streakStart) index; `streakHistory` answers the restart lookup.
 * `vi.mock` is hoisted above the imports, so the monitor never reaches mongoose.
 */
const db = vi.hoisted(() => ({
  alerts: [] as { robotId: string; type: string; streakStart: Date }[],
  /** What the stored readings say: last healthy reading, and first reading of the current streak. */
  streakHistory: { lastHealthy: null as Date | null, streakStart: null as Date | null }
}))

vi.mock('../database/index', () => {
  const query = (value: () => unknown) => ({ sort: () => ({ lean: async () => value() }) })
  return {
    models: {
      RobotTelemetry: {
        findOne: (filter: { $or?: unknown }) =>
          query(() => {
            const { lastHealthy, streakStart } = db.streakHistory
            if (filter.$or) return lastHealthy && { timestamp: lastHealthy }
            return streakStart && { timestamp: streakStart }
          })
      },
      BatteryAlert: {
        create: async (doc: { robotId: string; type: string; streakStart: Date }) => {
          const key = (a: typeof doc) => `${a.robotId}|${a.type}|${a.streakStart.getTime()}`
          if (db.alerts.some((alert) => key(alert) === key(doc))) {
            throw Object.assign(new Error('duplicate key'), { code: 11000 })
          }
          db.alerts.push(doc)
          return { toObject: () => ({ _id: { toString: () => `id-${db.alerts.length}` }, ...doc }) }
        }
      }
    }
  }
})

const T0 = Date.parse('2026-10-16T08:00:00.000Z')
const MINUTE = 60 * 1000

const reading = (atMs: number, batteryPercentage: number, isCharging = false, robotId = 'R1'): RobotTelemetry => ({
  robotId,
  batteryPercentage,
  isCharging,
  wifiSignalStrength: -50,
  temperature: 45,
  memoryUsage: 50,
  timestamp: new Date(T0 + atMs)
})

const types = async (monitor: BatteryAlertMonitor, r: RobotTelemetry) =>
  (await monitor.observe(r)).map((alert) => alert.type)

let monitor: BatteryAlertMonitor

beforeEach(() => {
  db.alerts = []
  db.streakHistory = { lastHealthy: null, streakStart: null }
  monitor = new BatteryAlertMonitor()
})

describe('BatteryAlertMonitor', () => {
  test('raises low battery once per streak, with the assignment message', async () => {
    await monitor.observe(reading(0, 50))
    const [alert] = await monitor.observe(reading(1000, 19.9))
    expect(alert).toMatchObject({ robotId: 'R1', type: 'low_battery', message: 'Robot R1 is low battery!' })
    expect(await types(monitor, reading(2000, 19))).toEqual([])
  })

  test('does not raise at exactly 20% or while charging', async () => {
    expect(await types(monitor, reading(0, 20))).toEqual([])
    expect(await types(monitor, reading(1000, 5, true))).toEqual([])
  })

  test('raises critical once the streak has lasted 5 minutes, not before', async () => {
    await monitor.observe(reading(0, 50))
    expect(await types(monitor, reading(1000, 19))).toEqual(['low_battery'])
    expect(await types(monitor, reading(1000 + 5 * MINUTE - 1, 18))).toEqual([])
    const [critical] = await monitor.observe(reading(1000 + 5 * MINUTE, 18))
    expect(critical).toMatchObject({ type: 'critical_battery', message: 'Robot R1 will be shut down soon!' })
    expect(await types(monitor, reading(1000 + 6 * MINUTE, 17))).toEqual([])
  })

  test('charging resets the streak, so both alerts can fire again', async () => {
    await monitor.observe(reading(0, 50))
    await monitor.observe(reading(1000, 19))
    await monitor.observe(reading(1000 + 5 * MINUTE, 18))
    await monitor.observe(reading(1000 + 5 * MINUTE + 1000, 18, true))

    const restart = 1000 + 10 * MINUTE
    expect(await types(monitor, reading(restart, 18))).toEqual(['low_battery'])
    expect(await types(monitor, reading(restart + 5 * MINUTE, 17))).toEqual(['critical_battery'])
  })

  test('battery back to 20% resets the streak', async () => {
    await monitor.observe(reading(0, 50))
    await monitor.observe(reading(1000, 19))
    await monitor.observe(reading(2000, 20))
    expect(await types(monitor, reading(3000, 19))).toEqual(['low_battery'])
  })

  test('ignores readings not newer than the last one seen', async () => {
    await monitor.observe(reading(0, 50))
    await monitor.observe(reading(5 * MINUTE, 50))
    expect(await types(monitor, reading(MINUTE, 10))).toEqual([])
  })

  test('tracks each robot separately', async () => {
    await monitor.observe(reading(0, 50, false, 'R1'))
    await monitor.observe(reading(0, 50, false, 'R2'))
    expect(await types(monitor, reading(1000, 10, false, 'R1'))).toEqual(['low_battery'])
    expect(await types(monitor, reading(1000, 10, false, 'R2'))).toEqual(['low_battery'])
  })

  test('after a restart, resumes the stored streak: critical fires if it began 5+ minutes ago', async () => {
    db.streakHistory = { lastHealthy: new Date(T0 - MINUTE), streakStart: new Date(T0) }
    expect(await types(monitor, reading(6 * MINUTE, 15))).toEqual(['low_battery', 'critical_battery'])
  })

  test('after a restart, does not re-raise alerts already stored for the streak', async () => {
    db.streakHistory = { lastHealthy: null, streakStart: new Date(T0) }
    await new BatteryAlertMonitor().observe(reading(6 * MINUTE, 15))
    expect(db.alerts).toHaveLength(2)

    // A fresh process sees the same streak; the unique index rejects both inserts.
    expect(await types(new BatteryAlertMonitor(), reading(7 * MINUTE, 14))).toEqual([])
    expect(db.alerts).toHaveLength(2)
  })

  test('evaluates one robot in call order even when observe is not awaited', async () => {
    const results = await Promise.all([
      monitor.observe(reading(0, 50)),
      monitor.observe(reading(1000, 19)),
      monitor.observe(reading(2000, 18))
    ])
    expect(results.map((alerts) => alerts.map((alert) => alert.type))).toEqual([[], ['low_battery'], []])
  })
})
