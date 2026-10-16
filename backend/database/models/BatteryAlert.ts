import { Schema, model } from 'mongoose'

export const BATTERY_ALERT_TYPES = ['low_battery', 'critical_battery'] as const
export type BatteryAlertType = (typeof BATTERY_ALERT_TYPES)[number]

export interface BatteryAlertData {
  robotId: string
  type: BatteryAlertType
  message: string
  /** Timestamp of the first reading of the low-battery streak that raised this alert. */
  streakStart: Date
  /** Timestamp of the reading that raised this alert. */
  triggeredAt: Date
  /** The robot's metrics in the reading that raised this alert. */
  reading: {
    batteryPercentage: number
    wifiSignalStrength: number
    isCharging: boolean
    temperature: number
    memoryUsage: number
  }
}

const batteryAlertSchema = new Schema<BatteryAlertData>(
  {
    robotId: { type: String, required: true },
    type: { type: String, required: true, enum: BATTERY_ALERT_TYPES },
    message: { type: String, required: true },
    streakStart: { type: Date, required: true },
    triggeredAt: { type: Date, required: true },
    reading: {
      batteryPercentage: { type: Number, required: true },
      wifiSignalStrength: { type: Number, required: true },
      isCharging: { type: Boolean, required: true },
      temperature: { type: Number, required: true },
      memoryUsage: { type: Number, required: true }
    }
  },
  {
    collection: 'battery_alerts',
    versionKey: false
  }
)

// Each alert type is raised once per streak, including across server restarts.
batteryAlertSchema.index({ robotId: 1, type: 1, streakStart: 1 }, { unique: true })
// Alert history, newest first: across the fleet and per robot.
batteryAlertSchema.index({ triggeredAt: -1 })
batteryAlertSchema.index({ robotId: 1, triggeredAt: -1 })

export const BatteryAlert = model<BatteryAlertData>('BatteryAlert', batteryAlertSchema)
