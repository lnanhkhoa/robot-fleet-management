'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Alert, Card, Input, Space, Table, Tag, Tooltip, Typography, type TableColumnsType } from 'antd'
import dayjs from 'dayjs'
import { useFleetMessages } from '../../components/FleetProvider'
import { useFetchJson } from '../../hooks/useFetchJson'
import type { AlertPage, BatteryAlert, BatteryAlertType } from '../../types/robot'
import { robotPath } from '../../utils/routes'

const { Text } = Typography

const ALERT_TYPES: Record<BatteryAlertType, { label: string; color: string }> = {
  low_battery: { label: 'Low battery', color: 'warning' },
  critical_battery: { label: 'Critical battery', color: 'error' }
}

interface AlertQuery {
  page: number
  pageSize: number
  type?: BatteryAlertType
  robotId?: string
}

const formatTime = (iso: string) => (
  <Tooltip title={dayjs(iso).format('YYYY-MM-DD HH:mm:ss')}>{dayjs(iso).format('MMM D, HH:mm:ss')}</Tooltip>
)

const alertsUrl = (query: AlertQuery) => {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize) })
  if (query.type) params.set('type', query.type)
  if (query.robotId) params.set('robotId', query.robotId)
  return `/api/alerts?${params}`
}

export default function AlertsPage() {
  const [query, setQuery] = useState<AlertQuery>({ page: 1, pageSize: 20 })
  const [alertsReceived, setAlertsReceived] = useState(0)

  useFleetMessages((message) => {
    if (message.type !== 'battery_alert') return
    setAlertsReceived((count) => count + 1)
  })

  // New alerts land on page 1, so only that page refetches when one arrives.
  const {
    data: page,
    error,
    loading
  } = useFetchJson<AlertPage>(alertsUrl(query), query.page === 1 ? alertsReceived : 0)

  const columns: TableColumnsType<BatteryAlert> = [
    {
      title: 'Time',
      dataIndex: 'triggeredAt',
      width: 150,
      render: formatTime
    },
    {
      title: 'Robot',
      dataIndex: 'robotId',
      render: (robotId: string) => (
        <Link href={robotPath(robotId)}>
          <Text strong>{robotId}</Text>
        </Link>
      )
    },
    {
      title: 'Alert',
      dataIndex: 'type',
      filters: Object.entries(ALERT_TYPES).map(([value, { label }]) => ({ text: label, value })),
      filterMultiple: false,
      filteredValue: query.type ? [query.type] : null,
      render: (type: BatteryAlertType) => <Tag color={ALERT_TYPES[type].color}>{ALERT_TYPES[type].label}</Tag>
    },
    { title: 'Message', dataIndex: 'message' },
    {
      title: 'Battery',
      key: 'battery',
      render: (_, { reading }) => `${reading.batteryPercentage.toFixed(1)}%`
    },
    {
      title: 'Charging',
      key: 'charging',
      render: (_, { reading }) => (reading.isCharging ? 'Yes' : 'No')
    },
    {
      title: 'WiFi',
      key: 'wifi',
      render: (_, { reading }) => `${reading.wifiSignalStrength} dBm`
    },
    {
      title: 'Temperature',
      key: 'temperature',
      render: (_, { reading }) => `${reading.temperature.toFixed(1)} °C`
    },
    {
      title: 'Memory',
      key: 'memory',
      render: (_, { reading }) => `${Math.round(reading.memoryUsage)}%`
    },
    {
      title: 'Low since',
      dataIndex: 'streakStart',
      width: 150,
      render: formatTime
    }
  ]

  return (
    <Card
      title="Alert history"
      extra={
        <Input.Search
          allowClear
          placeholder="Filter by robot ID"
          onSearch={(value) => {
            setQuery((current) => ({ ...current, page: 1, robotId: value.trim() || undefined }))
          }}
          style={{ width: 240 }}
        />
      }
    >
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        {error && <Alert type="error" showIcon title="Could not load alerts" description={error} />}
        <Table<BatteryAlert>
          rowKey="id"
          columns={columns}
          dataSource={page?.items}
          loading={loading}
          size="middle"
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: 'No alerts have been raised' }}
          pagination={{
            current: query.page,
            pageSize: query.pageSize,
            total: page?.total,
            showSizeChanger: true,
            showTotal: (total) => `${total} alerts`
          }}
          onChange={(pagination, filters) => {
            const type = (filters.type?.[0] as BatteryAlertType | undefined) ?? undefined
            setQuery((current) => ({
              ...current,
              type,
              // Changing the filter starts again from the newest alerts.
              page: type === current.type ? (pagination.current ?? 1) : 1,
              pageSize: pagination.pageSize ?? current.pageSize
            }))
          }}
        />
      </Space>
    </Card>
  )
}
