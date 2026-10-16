import mongoose from 'mongoose'
import { BatteryAlert } from './models/BatteryAlert'
import { ClientLogLine } from './models/ClientLogLine'
import { RobotTelemetry } from './models/RobotTelemetry'

const DEFAULT_DATABASE_URL = 'mongodb://localhost:27017/robot-fleet'

export const connectDB = async (): Promise<void> => {
  const databaseUrl = process.env.DATABASE_URL || DEFAULT_DATABASE_URL

  try {
    await mongoose.connect(databaseUrl, {})
    // Alert and log de-duplication rely on unique indexes, so they must exist before the first insert.
    await Promise.all([BatteryAlert.init(), ClientLogLine.init()])
    console.log('✅ Connected to MongoDB')
  } catch (error) {
    console.error('❌ Failed to connect to MongoDB:', error)
    process.exit(1)
  }
}

export const models = { RobotTelemetry, BatteryAlert, ClientLogLine }
