import { z } from 'zod'
import type { Types } from 'mongoose'
import { models } from '../database/index'
import { BATTERY_ALERT_TYPES, type BatteryAlertData, type BatteryAlertType } from '../database/models/BatteryAlert'
import { RobotIdSchema, type RobotTelemetry } from './validate'

// Keep in sync with frontend/src/utils/batteryAlerts.ts, which highlights low batteries.
export const LOW_BATTERY_THRESHOLD = 20
export const CRITICAL_BATTERY_AFTER_MS = 5 * 60 * 1000

const ALERT_MESSAGES: Record<BatteryAlertType, (robotId: string) => string> = {
  low_battery: (robotId) => `Robot ${robotId} is low battery!`,
  critical_battery: (robotId) => `Robot ${robotId} will be shut down soon!`
}

/** Alert as sent to dashboards and returned by `GET /api/alerts`. */
export type BatteryAlertDto = BatteryAlertData & { id: string }

const toDto = ({ _id, ...alert }: BatteryAlertData & { _id: Types.ObjectId }): BatteryAlertDto => ({
  id: _id.toString(),
  ...alert
})

const isLowBattery = (reading: Pick<RobotTelemetry, 'batteryPercentage' | 'isCharging'>) =>
  reading.batteryPercentage < LOW_BATTERY_THRESHOLD && !reading.isCharging

const isDuplicateKeyError = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000

/**
 * Finds when the robot's current low-battery streak started: the first reading after the
 * most recent reading that was not low (or the robot's first reading if it never was).
 */
const findLowBatterySince = async (robotId: string): Promise<Date | undefined> => {
  const { RobotTelemetry: Telemetry } = models
  const lastHealthy = await Telemetry.findOne(
    { robotId, $or: [{ batteryPercentage: { $gte: LOW_BATTERY_THRESHOLD } }, { isCharging: true }] },
    { timestamp: 1 }
  )
    .sort({ timestamp: -1 })
    .lean()

  const streakStart = await Telemetry.findOne(
    lastHealthy ? { robotId, timestamp: { $gt: lastHealthy.timestamp } } : { robotId },
    { timestamp: 1 }
  )
    .sort({ timestamp: 1 })
    .lean()

  return streakStart?.timestamp
}

interface LowBatteryStreak {
  since: Date
  raised: Set<BatteryAlertType>
}

/**
 * Raises battery alerts from the stored reading stream and persists each one with the reading that raised it.
 *
 * - Low battery: battery < 20% and not charging.
 * - Critical: that condition has held for 5+ minutes of robot time.
 * Each is raised once per streak; a streak ends on a reading with battery >= 20% or charging.
 * The unique (robotId, type, streakStart) index keeps "once" true across server restarts.
 */
export class BatteryAlertMonitor {
  // Missing: not seen since startup, so a streak may predate this process. null: last reading was healthy.
  #streaks = new Map<string, LowBatteryStreak | null>()
  #lastReadingAt = new Map<string, number>()
  #queues = new Map<string, Promise<unknown>>()

  /**
   * Resolves with the alerts newly raised by `reading`, which must already be stored.
   * One robot's readings are evaluated in call order; older-than-seen readings raise nothing.
   */
  observe(reading: RobotTelemetry): Promise<BatteryAlertDto[]> {
    const previous = this.#queues.get(reading.robotId) ?? Promise.resolve()
    const result = previous.then(() => this.#evaluate(reading))
    this.#queues.set(
      reading.robotId,
      result.catch(() => undefined)
    )
    return result
  }

  async #evaluate(reading: RobotTelemetry): Promise<BatteryAlertDto[]> {
    const { robotId } = reading
    const readingAt = reading.timestamp.getTime()
    if (readingAt <= (this.#lastReadingAt.get(robotId) ?? -Infinity)) return []
    this.#lastReadingAt.set(robotId, readingAt)

    if (!isLowBattery(reading)) {
      this.#streaks.set(robotId, null)
      return []
    }

    let streak = this.#streaks.get(robotId)
    if (!streak) {
      const knownStart = streak === undefined ? await findLowBatterySince(robotId) : undefined
      streak = { since: knownStart ?? reading.timestamp, raised: new Set() }
      this.#streaks.set(robotId, streak)
    }

    const due: BatteryAlertType[] = ['low_battery']
    if (readingAt - streak.since.getTime() >= CRITICAL_BATTERY_AFTER_MS) due.push('critical_battery')

    const raised: BatteryAlertDto[] = []
    for (const type of due) {
      if (streak.raised.has(type)) continue
      try {
        const alert = await models.BatteryAlert.create({
          robotId,
          type,
          message: ALERT_MESSAGES[type](robotId),
          streakStart: streak.since,
          triggeredAt: reading.timestamp,
          reading: {
            batteryPercentage: reading.batteryPercentage,
            wifiSignalStrength: reading.wifiSignalStrength,
            isCharging: reading.isCharging,
            temperature: reading.temperature,
            memoryUsage: reading.memoryUsage
          }
        })
        raised.push(toDto(alert.toObject()))
      } catch (error) {
        // Not marked raised, so the next reading of this streak retries the insert.
        if (!isDuplicateKeyError(error)) {
          console.error(`Failed to store ${type} alert for robot ${robotId}:`, error)
          continue
        }
      }
      streak.raised.add(type)
    }
    return raised
  }
}

export const AlertQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  robotId: RobotIdSchema.optional(),
  type: z.enum(BATTERY_ALERT_TYPES).optional()
})

export interface AlertPage {
  items: BatteryAlertDto[]
  total: number
  page: number
  pageSize: number
}

/** Alert history, newest first. */
export const listBatteryAlerts = async ({
  page,
  pageSize,
  robotId,
  type
}: z.output<typeof AlertQuerySchema>): Promise<AlertPage> => {
  const filter = { ...(robotId && { robotId }), ...(type && { type }) }
  const [items, total] = await Promise.all([
    models.BatteryAlert.find(filter)
      .sort({ triggeredAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    models.BatteryAlert.countDocuments(filter)
  ])
  return { items: items.map(toDto), total, page, pageSize }
}
