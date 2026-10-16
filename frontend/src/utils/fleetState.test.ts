import { describe, expect, test } from 'vitest'
import type { FleetRobot, Robot } from '../types/robot'
import { fleetReducer, type FleetState } from './fleetState'

const reading = (robotId: string, timestamp: string, batteryPercentage = 50): Robot => ({
  robotId,
  batteryPercentage,
  wifiSignalStrength: -50,
  isCharging: false,
  temperature: 45,
  memoryUsage: 50,
  timestamp
})

const fleetOf = (...robots: FleetRobot[]): FleetState => new Map(robots.map((robot) => [robot.robotId, robot]))

const OLD = '2026-10-16T08:00:00.000Z'
const NEW = '2026-10-16T08:00:01.000Z'

describe('fleetReducer', () => {
  test('a live update marks the robot online with the new reading', () => {
    const state = fleetOf({ robotId: 'R1', status: 'offline', latest: reading('R1', OLD) })
    const next = fleetReducer(state, { type: 'robot_update', robotId: 'R1', data: reading('R1', NEW, 42) })
    expect(next.get('R1')).toEqual({ robotId: 'R1', status: 'online', latest: reading('R1', NEW, 42) })
  })

  test('a live update older than the current reading changes nothing', () => {
    const state = fleetOf({ robotId: 'R1', status: 'online', latest: reading('R1', NEW) })
    expect(fleetReducer(state, { type: 'robot_update', robotId: 'R1', data: reading('R1', OLD) })).toBe(state)
  })

  test('a snapshot older than a live update keeps the live reading but takes the snapshot status', () => {
    const state = fleetOf({ robotId: 'R1', status: 'online', latest: reading('R1', NEW, 42) })
    const next = fleetReducer(state, {
      type: 'initial_robots',
      robots: [{ robotId: 'R1', status: 'offline', latest: reading('R1', OLD, 90) }]
    })
    expect(next.get('R1')).toEqual({ robotId: 'R1', status: 'offline', latest: reading('R1', NEW, 42) })
  })

  test('a snapshot keeps robots seen live but missing from it', () => {
    const live: FleetRobot = { robotId: 'R2', status: 'online', latest: reading('R2', NEW) }
    const next = fleetReducer(fleetOf(live), { type: 'initial_robots', robots: [{ robotId: 'R1', status: 'online' }] })
    expect([...next.keys()].sort()).toEqual(['R1', 'R2'])
    expect(next.get('R2')).toEqual(live)
  })

  test('disconnect marks the robot offline and keeps its last reading', () => {
    const state = fleetOf({ robotId: 'R1', status: 'online', latest: reading('R1', NEW) })
    const next = fleetReducer(state, { type: 'robot_disconnected', robotId: 'R1' })
    expect(next.get('R1')).toEqual({ robotId: 'R1', status: 'offline', latest: reading('R1', NEW) })
  })

  test('connect adds a robot that has not reported yet', () => {
    const next = fleetReducer(fleetOf(), { type: 'robot_connected', robotId: 'R9' })
    expect(next.get('R9')).toEqual({ robotId: 'R9', status: 'online', latest: undefined })
  })

  test('messages that do not change the fleet keep the same state object', () => {
    const state = fleetOf({ robotId: 'R1', status: 'online', latest: reading('R1', NEW) })
    expect(fleetReducer(state, { type: 'robot_connected', robotId: 'R1' })).toBe(state)
    expect(fleetReducer(state, { type: 'error', errors: ['x'] })).toBe(state)
  })

  test('never mutates the previous state', () => {
    const state = fleetOf({ robotId: 'R1', status: 'online', latest: reading('R1', OLD) })
    fleetReducer(state, { type: 'robot_update', robotId: 'R1', data: reading('R1', NEW) })
    fleetReducer(state, { type: 'robot_disconnected', robotId: 'R1' })
    expect(state.get('R1')).toEqual({ robotId: 'R1', status: 'online', latest: reading('R1', OLD) })
  })
})
