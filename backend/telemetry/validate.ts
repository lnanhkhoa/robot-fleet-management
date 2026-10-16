import { z } from 'zod'

export const RobotIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)

// Bounds follow the documented robot data format (INSTRUCTIONS.md).
const TelemetryPayloadSchema = z.object({
  robotId: RobotIdSchema.optional(),
  batteryPercentage: z.number().min(0).max(100),
  wifiSignalStrength: z.number().min(-100).max(0),
  isCharging: z.boolean(),
  temperature: z.number().min(-50).max(150),
  memoryUsage: z.number().min(0).max(100),
  timestamp: z.iso.datetime({ offset: true }).transform((value) => new Date(value))
})

export type RobotTelemetry = Omit<z.output<typeof TelemetryPayloadSchema>, 'robotId'> & {
  robotId: string
}

export type ValidationResult = { ok: true; value: RobotTelemetry } | { ok: false; errors: string[] }

/**
 * Validates one telemetry message. `connectionRobotId` is the id the robot
 * connected with on upgrade; a payload `robotId`, when present, must match it.
 */
export const validateTelemetry = (payload: unknown, connectionRobotId: string): ValidationResult => {
  const result = TelemetryPayloadSchema.safeParse(payload)
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.map((issue) =>
        issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message
      )
    }
  }

  if (result.data.robotId !== undefined && result.data.robotId !== connectionRobotId) {
    return { ok: false, errors: [`robotId: must match connection robotId "${connectionRobotId}"`] }
  }

  return { ok: true, value: { ...result.data, robotId: connectionRobotId } }
}
