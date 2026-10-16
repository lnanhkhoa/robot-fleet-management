import { models } from '../database/index'
import type { RobotTelemetry } from './validate'

export interface FleetRobot {
  robotId: string
  status: 'online' | 'offline'
  latest?: RobotTelemetry
}

/**
 * Latest reading for every robot that has ever reported, plus robots connected without data yet.
 * `onlineRobots` is read only after all queries finish, so status is current as of sending.
 */
export const loadFleetSnapshot = async (onlineRobots: ReadonlyMap<string, number>): Promise<FleetRobot[]> => {
  const latestReadings = await models.RobotTelemetry.aggregate<{ _id: string; latest: RobotTelemetry }>([
    { $sort: { robotId: 1, timestamp: -1 } },
    { $group: { _id: '$robotId', latest: { $first: '$$ROOT' } } },
    { $project: { 'latest._id': 0 } }
  ])

  const fleet: FleetRobot[] = latestReadings.map(({ _id: robotId, latest }) => ({
    robotId,
    status: onlineRobots.has(robotId) ? 'online' : 'offline',
    latest
  }))

  const reported = new Set(fleet.map((robot) => robot.robotId))
  for (const robotId of onlineRobots.keys()) {
    if (!reported.has(robotId)) fleet.push({ robotId, status: 'online' })
  }

  return fleet.sort((a, b) => a.robotId.localeCompare(b.robotId))
}
