import type { FleetRobot, Robot, WebSocketMessage } from '../types/robot'

export type FleetState = ReadonlyMap<string, FleetRobot>

const newer = (current: Robot | undefined, incoming: Robot | undefined) =>
  !current || (incoming !== undefined && Date.parse(incoming.timestamp) > Date.parse(current.timestamp))
    ? incoming
    : current

/**
 * Applies one dashboard message. Live updates can arrive before the snapshot that was
 * requested earlier, so a robot's `latest` only ever moves forward in time.
 */
export function fleetReducer(state: FleetState, message: WebSocketMessage): FleetState {
  switch (message.type) {
    case 'initial_robots': {
      const next = new Map<string, FleetRobot>()
      for (const robot of message.robots) {
        next.set(robot.robotId, {
          robotId: robot.robotId,
          status: robot.status,
          latest: newer(state.get(robot.robotId)?.latest, robot.latest)
        })
      }
      // Keep robots seen live but missing from the snapshot (e.g. first reading raced it).
      for (const [robotId, entry] of state) {
        if (!next.has(robotId)) next.set(robotId, entry)
      }
      return next
    }
    case 'robot_update': {
      const current = state.get(message.robotId)
      const latest = newer(current?.latest, message.data)
      if (current && latest === current.latest && current.status === 'online') return state
      return new Map(state).set(message.robotId, { robotId: message.robotId, status: 'online', latest })
    }
    case 'robot_connected':
    case 'robot_disconnected': {
      const status = message.type === 'robot_connected' ? 'online' : 'offline'
      const current = state.get(message.robotId)
      if (current?.status === status) return state
      return new Map(state).set(message.robotId, { robotId: message.robotId, latest: current?.latest, status })
    }
    case 'battery_alert':
    case 'error':
      return state
  }
}
