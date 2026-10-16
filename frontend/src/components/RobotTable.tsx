'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Badge,
  Progress,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  type TableColumnType,
  type TableColumnsType
} from 'antd'
import { ThunderboltFilled } from '@ant-design/icons'
import dayjs from 'dayjs'
import type { FleetRobot, Robot } from '../types/robot'
import { isLowBattery } from '../utils/batteryAlerts'
import { LogController, useEventCount } from '../utils/eventLog'
import { exportLog } from '../utils/logShipper'
import { robotPath } from '../utils/routes'

const { Text } = Typography

const NO_DATA = <Text type="secondary">—</Text>

const wifiTag = (dBm: number) => {
  if (dBm >= -50) return <Tag color="green">{dBm} dBm</Tag>
  if (dBm >= -67) return <Tag color="blue">{dBm} dBm</Tag>
  if (dBm >= -80) return <Tag color="orange">{dBm} dBm</Tag>
  return <Tag color="red">{dBm} dBm</Tag>
}

type Metric = keyof Pick<Robot, 'batteryPercentage' | 'wifiSignalStrength' | 'temperature' | 'memoryUsage'>

/** Sorts by a reading metric; robots without a reading stay last in both directions. */
const byMetric =
  (metric: Metric) =>
  (a: FleetRobot, b: FleetRobot, order?: TableColumnType<FleetRobot>['sortOrder']): number => {
    const x = a.latest?.[metric]
    const y = b.latest?.[metric]
    if (x === undefined || y === undefined) {
      if (x === y) return 0
      const missingLast = x === undefined ? 1 : -1
      // antd negates the result for descending order, so pre-negate to keep missing rows last.
      return order === 'descend' ? -missingLast : missingLast
    }
    return x - y
  }

const columns: TableColumnsType<FleetRobot> = [
  {
    title: 'Robot',
    dataIndex: 'robotId',
    defaultSortOrder: 'ascend',
    sorter: (a, b) => a.robotId.localeCompare(b.robotId),
    render: (robotId: string) => (
      <Link href={robotPath(robotId)}>
        <Text strong>{robotId}</Text>
      </Link>
    )
  },
  {
    title: 'Status',
    dataIndex: 'status',
    filters: [
      { text: 'Online', value: 'online' },
      { text: 'Offline', value: 'offline' }
    ],
    onFilter: (value, robot) => robot.status === value,
    render: (status: FleetRobot['status']) =>
      status === 'online' ? <Badge status="success" text="Online" /> : <Badge status="default" text="Offline" />
  },
  {
    title: 'Battery',
    key: 'battery',
    width: 220,
    sorter: byMetric('batteryPercentage'),
    render: (_, { latest }) =>
      latest ? (
        <Progress
          percent={latest.batteryPercentage}
          size="small"
          style={{ width: 140, margin: 0 }}
          format={(percent) => `${percent?.toFixed(1)}%`}
          status={isLowBattery(latest) ? 'exception' : 'normal'}
        />
      ) : (
        NO_DATA
      )
  },
  {
    title: 'Charging',
    key: 'charging',
    render: (_, { latest }) => {
      if (!latest) return NO_DATA
      return latest.isCharging ? (
        <Tag color="gold" icon={<ThunderboltFilled />}>
          Charging
        </Tag>
      ) : (
        <Tag>Not charging</Tag>
      )
    }
  },
  {
    title: 'WiFi',
    key: 'wifi',
    sorter: byMetric('wifiSignalStrength'),
    render: (_, { latest }) => (latest ? wifiTag(latest.wifiSignalStrength) : NO_DATA)
  },
  {
    title: 'Temperature',
    key: 'temperature',
    sorter: byMetric('temperature'),
    render: (_, { latest }) => (latest ? `${latest.temperature.toFixed(1)} °C` : NO_DATA)
  },
  {
    title: 'Memory',
    key: 'memory',
    width: 160,
    sorter: byMetric('memoryUsage'),
    render: (_, { latest }) =>
      latest ? (
        <Progress percent={Math.round(latest.memoryUsage)} size="small" style={{ width: 120, margin: 0 }} />
      ) : (
        NO_DATA
      )
  },
  {
    title: 'Last update',
    key: 'timestamp',
    render: (_, { latest }) =>
      latest ? (
        <Tooltip title={dayjs(latest.timestamp).format('YYYY-MM-DD HH:mm:ss')}>
          {dayjs(latest.timestamp).format('HH:mm:ss')}
        </Tooltip>
      ) : (
        NO_DATA
      )
  }
]

export default function RobotTable({ robots, loading }: { robots: FleetRobot[]; loading: boolean }) {
  const router = useRouter()
  const [robotOpens, countRobotOpen] = useEventCount()
  const [tableChanges, countTableChange] = useEventCount()

  return (
    <>
      {/* Event counts for LogController (Q4). */}
      <Space size="large" style={{ marginBottom: 12 }}>
        <Text type="secondary">
          Robot opens: <LogController exportLog={exportLog}>{robotOpens}</LogController>
        </Text>
        <Text type="secondary">
          Table changes: <LogController exportLog={exportLog}>{tableChanges}</LogController>
        </Text>
      </Space>
      <Table<FleetRobot>
        rowKey="robotId"
        columns={columns}
        dataSource={robots}
        loading={loading}
        pagination={false}
        size="middle"
        locale={{ emptyText: 'No robots have reported yet' }}
        onChange={countTableChange}
        onRow={(robot) => ({
          onClick: (event) => {
            countRobotOpen()
            // A click on the robot ID link already navigates.
            if (!(event.target as HTMLElement).closest('a')) router.push(robotPath(robot.robotId))
          },
          style: { cursor: 'pointer' }
        })}
      />
    </>
  )
}
