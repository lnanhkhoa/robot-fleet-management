'use client'

import { useMemo } from 'react'
import { Card, Col, Row, Statistic } from 'antd'
import RobotTable from '../components/RobotTable'
import { useFleet } from '../components/FleetProvider'
import { isLowBattery } from '../utils/batteryAlerts'

const FLEET_MESSAGES = new Set(['initial_robots', 'robot_update', 'robot_connected', 'robot_disconnected'])

export default function Dashboard() {
  const { fleet, hasSnapshot } = useFleet()

  const robots = useMemo(() => [...fleet.values()], [fleet])
  const onlineRobots = robots.filter((robot) => robot.status === 'online')
  const chargingCount = onlineRobots.filter((robot) => robot.latest?.isCharging).length
  const lowBatteryCount = onlineRobots.filter((robot) => robot.latest && isLowBattery(robot.latest)).length

  return (
    <>
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="Robots" value={robots.length} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="Online" value={onlineRobots.length} suffix={`/ ${robots.length}`} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic title="Charging" value={chargingCount} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card>
            <Statistic
              title="Low battery"
              value={lowBatteryCount}
              styles={lowBatteryCount > 0 ? { content: { color: '#cf1322' } } : undefined}
            />
          </Card>
        </Col>
      </Row>

      <Card title="Robots">
        <RobotTable robots={robots} loading={!hasSnapshot} />
      </Card>
    </>
  )
}
