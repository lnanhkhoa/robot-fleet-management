export interface Robot {
  robotId: string
  batteryPercentage: number
  wifiSignalStrength: number
  isCharging: boolean
  temperature: number
  memoryUsage: number
  timestamp: string
}

export type BatteryAlertType = 'low_battery' | 'critical_battery'

/** A stored battery alert, as broadcast to dashboards and returned by `GET /api/alerts`. */
export interface BatteryAlert {
  id: string
  robotId: string
  type: BatteryAlertType
  message: string
  /** Timestamp of the first reading of the low-battery streak that raised the alert. */
  streakStart: string
  /** Timestamp of the reading that raised the alert. */
  triggeredAt: string
  /** The robot's metrics in that reading. */
  reading: Omit<Robot, 'robotId' | 'timestamp'>
}

export interface AlertPage {
  items: BatteryAlert[]
  total: number
  page: number
  pageSize: number
}

/** Averages of one robot's readings within one time bucket. */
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

/** `GET /api/robots/:robotId/telemetry`: the last `windowMs` of readings in `bucketMs` buckets, oldest first. */
export interface TelemetryHistory {
  robotId: string
  bucketMs: number
  windowMs: number
  /** Window end, epoch milliseconds. */
  to: number
  /** Newest reading included (epoch ms); readings at or before it are already counted. */
  lastTimestamp: number | null
  buckets: TelemetryBucket[]
}

export type RobotConnectionStatus = 'online' | 'offline'

/** One entry of the fleet snapshot sent when a dashboard connects. */
export interface FleetRobot {
  robotId: string
  status: RobotConnectionStatus
  /** Absent for a robot that connected but has not reported yet. */
  latest?: Robot
}

export type WebSocketMessage =
  | { type: 'initial_robots'; robots: FleetRobot[] }
  | { type: 'robot_update'; robotId: string; data: Robot }
  | { type: 'robot_connected'; robotId: string }
  | { type: 'robot_disconnected'; robotId: string }
  | { type: 'battery_alert'; alert: BatteryAlert }
  | { type: 'error'; errors: string[] }
