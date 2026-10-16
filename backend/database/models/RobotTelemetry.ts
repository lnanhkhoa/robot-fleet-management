import { Schema, model } from 'mongoose'
import type { RobotTelemetry as RobotTelemetryData } from '../../telemetry/validate'

const robotTelemetrySchema = new Schema<RobotTelemetryData>(
  {
    robotId: { type: String, required: true },
    batteryPercentage: { type: Number, required: true, min: 0, max: 100 },
    wifiSignalStrength: { type: Number, required: true, min: -100, max: 0 },
    isCharging: { type: Boolean, required: true },
    temperature: { type: Number, required: true },
    memoryUsage: { type: Number, required: true, min: 0, max: 100 },
    timestamp: { type: Date, required: true }
  },
  {
    collection: 'robot_telemetry',
    versionKey: false
  }
)

// Serves per-robot history and latest-reading queries, newest first.
robotTelemetrySchema.index({ robotId: 1, timestamp: -1 })

export const RobotTelemetry = model<RobotTelemetryData>('RobotTelemetry', robotTelemetrySchema)
