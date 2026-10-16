'use client'

import { useState } from 'react'
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  DatePicker,
  Empty,
  Input,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
  type TableColumnsType
} from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import dayjs, { type Dayjs } from 'dayjs'
import { Bar, BarChart, CartesianGrid, Cell, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts'
import { useFetchJson } from '../../hooks/useFetchJson'
import type { LogLine, LogLinePage, LogStatusSummary } from '../../types/logs'
import { STATUS_CODES } from '../../utils/LogController'

const { Text } = Typography

/** Matches the server's limit (MAX_LOG_WINDOW_MS). */
const MAX_WINDOW_HOURS = 24
const TOP_STATUSES = 15
const STATUS_OPTIONS = [...STATUS_CODES].sort().map((status) => ({ value: status, label: status }))

const lastHours = (hours: number) => (): [Dayjs, Dayjs] => [dayjs().subtract(hours, 'hour'), dayjs()]
const PRESETS = [
  { label: 'Last 15 minutes', value: () => [dayjs().subtract(15, 'minute'), dayjs()] as [Dayjs, Dayjs] },
  { label: 'Last hour', value: lastHours(1) },
  { label: 'Last 6 hours', value: lastHours(6) },
  { label: 'Last 24 hours', value: lastHours(24) }
]

interface LogFilters {
  from: Dayjs
  to: Dayjs
  connectionId?: string
  status?: string
}

const windowParams = ({ from, to, connectionId }: LogFilters) => {
  const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
  if (connectionId) params.set('connectionId', connectionId)
  return params
}

const shortId = (id: string) => (
  <Tooltip title={id}>
    <Text code>{id.slice(0, 8)}</Text>
  </Tooltip>
)

export default function LogsPage() {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const [filters, setFilters] = useState<LogFilters>(() => {
    const [from, to] = lastHours(1)()
    return { from, to }
  })
  const [paging, setPaging] = useState({ page: 1, pageSize: 50 })

  /** Any filter change starts again from the newest lines. */
  const applyFilters = (change: Partial<LogFilters>) => {
    setFilters((current) => ({ ...current, ...change }))
    setPaging((current) => ({ ...current, page: 1 }))
  }

  const linesParams = windowParams(filters)
  if (filters.status) linesParams.set('status', filters.status)
  linesParams.set('page', String(paging.page))
  linesParams.set('pageSize', String(paging.pageSize))

  const summary = useFetchJson<LogStatusSummary>(`/api/logs/statuses?${windowParams(filters)}`)
  const lines = useFetchJson<LogLinePage>(`/api/logs/lines?${linesParams}`)
  const topStatuses = summary.data?.statuses.slice(0, TOP_STATUSES) ?? []

  const columns: TableColumnsType<LogLine> = [
    {
      title: 'Time',
      dataIndex: 'start',
      width: 130,
      render: (start: string | null) =>
        start ? (
          <Tooltip title={dayjs(start).format('YYYY-MM-DD HH:mm:ss.SSS')}>
            {dayjs(start).format('HH:mm:ss.SSS')}
          </Tooltip>
        ) : (
          <Text type="secondary">—</Text>
        )
    },
    {
      title: 'Statuses',
      key: 'statuses',
      render: (_, { statuses, raw }) =>
        raw ? (
          <Text code>{raw}</Text>
        ) : (
          <Space size={[4, 4]} wrap>
            {statuses.map((status, position) => (
              <Tag key={position} color={status === filters.status ? 'processing' : undefined}>
                {status}
              </Tag>
            ))}
          </Space>
        )
    },
    {
      title: 'Browser',
      dataIndex: 'connectionId',
      width: 110,
      render: (connectionId: string) => (
        <Tooltip title={`Show only ${connectionId}`}>
          <Typography.Link onClick={() => applyFilters({ connectionId })}>
            <Text code>{connectionId.slice(0, 8)}</Text>
          </Typography.Link>
        </Tooltip>
      )
    },
    {
      title: 'Source',
      key: 'source',
      width: 150,
      render: (_, { sourceId, index }) => (
        <Space size={4}>
          {shortId(sourceId)}
          <Text type="secondary">#{index}</Text>
        </Space>
      )
    }
  ]

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card>
        <Space size="middle" wrap>
          <DatePicker.RangePicker
            showTime
            allowClear={false}
            presets={PRESETS}
            value={[filters.from, filters.to]}
            onChange={(range) => {
              const [from, to] = range ?? []
              if (!from || !to) return
              if (to.diff(from, 'hour', true) > MAX_WINDOW_HOURS) {
                message.warning(`A window can span at most ${MAX_WINDOW_HOURS} hours; the start was moved.`)
                applyFilters({ from: to.subtract(MAX_WINDOW_HOURS, 'hour'), to })
                return
              }
              applyFilters({ from, to })
            }}
          />
          <Select
            showSearch
            allowClear
            placeholder="Any status"
            options={STATUS_OPTIONS}
            value={filters.status}
            onChange={(status?: string) => applyFilters({ status })}
            style={{ width: 240 }}
          />
          <Input.Search
            allowClear
            placeholder="Browser (connection) ID"
            defaultValue={filters.connectionId}
            key={filters.connectionId ?? ''}
            onSearch={(value) => applyFilters({ connectionId: value.trim() || undefined })}
            style={{ width: 300 }}
          />
          <Tooltip title="Keep the window length and move it to end now">
            <Button
              icon={<ReloadOutlined />}
              onClick={() => applyFilters({ from: dayjs().subtract(filters.to.diff(filters.from)), to: dayjs() })}
            >
              Refresh
            </Button>
          </Tooltip>
        </Space>
      </Card>

      <Card title="Statuses in this window" extra={<Text type="secondary">Click a bar to list its lines</Text>}>
        {summary.error && <Alert type="error" showIcon title="Could not load statuses" description={summary.error} />}
        {!summary.data && !summary.error && (
          <div style={{ textAlign: 'center', padding: 48 }}>
            <Spin />
          </div>
        )}
        {summary.data && summary.data.total === 0 && <Empty description="No log lines in this window" />}
        {summary.data && summary.data.total > 0 && (
          <Spin spinning={summary.loading}>
            <Row gutter={[24, 16]}>
              <Col xs={24} md={6}>
                <Space orientation="vertical" size="large">
                  <Statistic title="Log lines" value={summary.data.total} />
                  <Statistic title="Distinct statuses" value={summary.data.statuses.length} />
                </Space>
              </Col>
              <Col xs={24} md={18}>
                <BarChart
                  responsive
                  data={topStatuses}
                  layout="vertical"
                  margin={{ left: 40 }}
                  style={{ width: '100%', height: TOP_STATUSES * 24 + 40 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" />
                  <YAxis type="category" dataKey="status" width={150} interval={0} tick={{ fontSize: 12 }} />
                  <ChartTooltip formatter={(count) => [`${count} lines`, 'With this status']} />
                  <Bar
                    dataKey="count"
                    isAnimationActive={false}
                    cursor="pointer"
                    onClick={(entry) => {
                      const { status } = entry.payload as { status: string }
                      applyFilters({ status: status === filters.status ? undefined : status })
                    }}
                  >
                    {topStatuses.map(({ status }) => (
                      <Cell
                        key={status}
                        fill={status === filters.status ? token.colorPrimary : token.colorPrimaryBorder}
                      />
                    ))}
                  </Bar>
                </BarChart>
                <Text type="secondary">
                  Top {topStatuses.length} of {summary.data.statuses.length} statuses by number of lines.
                </Text>
              </Col>
            </Row>
          </Spin>
        )}
      </Card>

      <Card
        title="Log lines"
        extra={
          <Space size="small" wrap>
            {filters.status && (
              <Tag closable onClose={() => applyFilters({ status: undefined })}>
                Status: {filters.status}
              </Tag>
            )}
            {filters.connectionId && (
              <Tag closable onClose={() => applyFilters({ connectionId: undefined })}>
                Browser: {filters.connectionId.slice(0, 8)}
              </Tag>
            )}
            <Text type="secondary">Newest first</Text>
          </Space>
        }
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          {lines.error && <Alert type="error" showIcon title="Could not load log lines" description={lines.error} />}
          <Table<LogLine>
            rowKey="id"
            columns={columns}
            dataSource={lines.data?.items}
            loading={lines.loading}
            size="small"
            locale={{ emptyText: 'No log lines match these filters' }}
            pagination={{
              current: paging.page,
              pageSize: paging.pageSize,
              total: lines.data?.total,
              showSizeChanger: true,
              pageSizeOptions: [20, 50, 100, 200],
              showTotal: (total) => `${total.toLocaleString()} lines`
            }}
            onChange={(pagination) =>
              setPaging({ page: pagination.current ?? 1, pageSize: pagination.pageSize ?? paging.pageSize })
            }
          />
        </Space>
      </Card>
    </Space>
  )
}
