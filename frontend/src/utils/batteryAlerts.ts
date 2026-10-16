import type { Robot } from '../types/robot'

// Keep in sync with backend/telemetry/batteryAlerts.ts, which raises the alerts.
export const LOW_BATTERY_THRESHOLD = 20

export const isLowBattery = (reading: Pick<Robot, 'batteryPercentage' | 'isCharging'>) =>
  reading.batteryPercentage < LOW_BATTERY_THRESHOLD && !reading.isCharging
