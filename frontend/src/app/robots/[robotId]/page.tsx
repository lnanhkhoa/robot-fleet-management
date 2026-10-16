'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Alert, Badge, Breadcrumb, Card, Col, Empty, Result, Row, Space, Spin, Statistic, Typography } from 'antd'
import dayjs from 'dayjs'
import TelemetryCharts from '../../../components/TelemetryCharts'
import { useFleet } from '../../../components/FleetProvider'
import type { Robot, TelemetryHistory } from '../../../types/robot'
import { fetchJson } from '../../../hooks/useFetchJson'
import { LogController, useEventCount } from '../../../utils/eventLog'
import { exportLog } from '../../../utils/logShipper'
import { mergeReading } from '../../../utils/telemetryHistory'

const { Title, Text } = Typography

type HistoryResult = { robotId: string; history: TelemetryHistory } | { robotId: string; error: string }

export default function RobotDetailPage() {
  const { robotId } = useParams<{ robotId: string }>()
  const { fleet, hasSnapshot, onMessage } = useFleet()
  const [result, setResult] = useState<HistoryResult | null>(null)
  const [liveUpdates, countLiveUpdate] = useEventCount()

  useEffect(() => {
    const controller = new AbortController()
    // Live readings that arrive while the history loads; merged once it is in (older ones are skipped).
    let pending: Robot[] | null = []

    const unsubscribe = onMessage((message) => {
      if (message.type === 'robot_connected' || message.type === 'robot_disconnected') {
        if (message.robotId === robotId) countLiveUpdate()
        return
      }
      if (message.type !== 'robot_update' || message.robotId !== robotId) return
      countLiveUpdate()
      const reading = message.data
      if (pending) {
        pending.push(reading)
        return
      }
      setResult((current) =>
        current && 'history' in current ? { robotId, history: mergeReading(current.history, reading) } : current
      )
    })

    fetchJson<TelemetryHistory>(`/api/robots/${encodeURIComponent(robotId)}/telemetry`, controller.signal).then(
      (history) => {
        const buffered = pending ?? []
        pending = null
        setResult({ robotId, history: buffered.reduce(mergeReading, history) })
      },
      (error: Error) => {
        pending = null
        if (!controller.signal.aborted) setResult({ robotId, error: error.message })
      }
    )

    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [robotId, onMessage, countLiveUpdate])

  const robot = fleet.get(robotId)
  const latest = robot?.latest
  const current = result?.robotId === robotId ? result : null

  if (hasSnapshot && !robot) {
    return (
      <Result
        status="404"
        title={`Robot ${robotId} not found`}
        subTitle="This robot has never connected or reported."
        extra={<Link href="/">Back to dashboard</Link>}
      />
    )
  }

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Breadcrumb items={[{ title: <Link href="/">Dashboard</Link> }, { title: robotId }]} />

      <Card>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Space size="large" wrap>
            <Title level={3} style={{ margin: 0 }}>
              {robotId}
            </Title>
            {robot &&
              (robot.status === 'online' ? (
                <Badge status="success" text="Online" />
              ) : (
                <Badge status="default" text="Offline" />
              ))}
            {latest && (
              <Text type="secondary">Last update {dayjs(latest.timestamp).format('YYYY-MM-DD HH:mm:ss')}</Text>
            )}
          </Space>
          {latest && (
            <Row gutter={[16, 16]}>
              <Col xs={12} md={4}>
                <Statistic title="Battery" value={latest.batteryPercentage} precision={1} suffix="%" />
              </Col>
              <Col xs={12} md={4}>
                <Statistic title="Charging" value={latest.isCharging ? 'Yes' : 'No'} />
              </Col>
              <Col xs={12} md={4}>
                <Statistic title="WiFi" value={latest.wifiSignalStrength} suffix="dBm" />
              </Col>
              <Col xs={12} md={4}>
                <Statistic title="Temperature" value={latest.temperature} precision={1} suffix="°C" />
              </Col>
              <Col xs={12} md={4}>
                <Statistic title="Memory" value={latest.memoryUsage} precision={0} suffix="%" />
              </Col>
            </Row>
          )}
        </Space>
      </Card>

      <Card title="Last 6 hours" extra={<Text type="secondary">1-minute averages, updating live</Text>}>
        {!current && (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        )}
        {current && 'error' in current && (
          <Alert type="error" showIcon title="Could not load history" description={current.error} />
        )}
        {current && 'history' in current && current.history.buckets.length === 0 && (
          <Empty description="No readings in the last 6 hours" />
        )}
        {current && 'history' in current && current.history.buckets.length > 0 && (
          <TelemetryCharts history={current.history} />
        )}
      </Card>
    </Space>
  )
}
