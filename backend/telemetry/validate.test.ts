import { describe, expect, test } from 'vitest'
import { validateTelemetry } from './validate'

const payload = {
  batteryPercentage: 85.5,
  wifiSignalStrength: -45,
  isCharging: false,
  temperature: 42.3,
  memoryUsage: 67,
  timestamp: '2024-01-15T10:30:00.000Z'
}

describe('validateTelemetry', () => {
  test('accepts a documented reading and takes robotId from the connection', () => {
    const result = validateTelemetry(payload, 'ROBOT_001')
    expect(result).toEqual({
      ok: true,
      value: { ...payload, robotId: 'ROBOT_001', timestamp: new Date('2024-01-15T10:30:00.000Z') }
    })
  })

  test('accepts a payload robotId equal to the connection robotId', () => {
    expect(validateTelemetry({ ...payload, robotId: 'ROBOT_001' }, 'ROBOT_001').ok).toBe(true)
  })

  test('rejects a payload robotId that differs from the connection robotId', () => {
    const result = validateTelemetry({ ...payload, robotId: 'ROBOT_002' }, 'ROBOT_001')
    expect(result).toEqual({ ok: false, errors: ['robotId: must match connection robotId "ROBOT_001"'] })
  })

  test('accepts range boundaries inclusively', () => {
    const bounds = { ...payload, batteryPercentage: 0, wifiSignalStrength: 0, memoryUsage: 100 }
    expect(validateTelemetry(bounds, 'R1').ok).toBe(true)
  })

  test.each([
    ['batteryPercentage', 100.1],
    ['batteryPercentage', -1],
    ['wifiSignalStrength', 1],
    ['wifiSignalStrength', -101],
    ['memoryUsage', 101],
    ['isCharging', 'false'],
    ['timestamp', 'yesterday']
  ])('rejects %s = %p, naming the field', (field, value) => {
    const result = validateTelemetry({ ...payload, [field]: value }, 'R1')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some((error) => error.startsWith(`${field}:`))).toBe(true)
  })

  test('rejects a reading with a missing metric', () => {
    const { temperature: _, ...missing } = payload
    const result = validateTelemetry(missing, 'R1')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.some((error) => error.startsWith('temperature:'))).toBe(true)
  })

  test('rejects a non-object payload', () => {
    expect(validateTelemetry([payload], 'R1').ok).toBe(false)
    expect(validateTelemetry(null, 'R1').ok).toBe(false)
  })
})
