'use client'

import { useMemo } from 'react'
import { Card, Col, Row, theme } from 'antd'
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts'
import dayjs from 'dayjs'
import type { TelemetryBucket, TelemetryHistory } from '../types/robot'
import { LOW_BATTERY_THRESHOLD } from '../utils/batteryAlerts'

type Metric = Exclude<keyof TelemetryBucket, 'time' | 'count'>
/** A bucket, or an all-null gap marker that breaks the line where the robot did not report. */
type ChartPoint = { time: number } & { [K in Metric]: number | null }

const HOUR_MS = 60 * 60 * 1000

interface ChartSpec {
  metric: Metric
  title: string
  domain: [number | 'auto', number | 'auto']
  format: (value: number) => string
  colorToken: 'colorSuccess' | 'colorWarning' | 'colorPrimary' | 'colorError' | 'colorInfo'
  step?: boolean
  reference?: { value: number; label: string }
}

const CHARTS: ChartSpec[] = [
  {
    metric: 'batteryPercentage',
    title: 'Battery',
    domain: [0, 100],
    format: (value) => `${value.toFixed(1)}%`,
    colorToken: 'colorSuccess',
    reference: { value: LOW_BATTERY_THRESHOLD, label: 'Low' }
  },
  {
    metric: 'chargingRatio',
    title: 'Charging (share of each minute)',
    domain: [0, 1],
    format: (value) => `${Math.round(value * 100)}%`,
    colorToken: 'colorWarning',
    step: true
  },
  {
    metric: 'wifiSignalStrength',
    title: 'WiFi signal',
    domain: [-100, 0],
    format: (value) => `${value.toFixed(0)} dBm`,
    colorToken: 'colorPrimary'
  },
  {
    metric: 'temperature',
    title: 'Temperature',
    domain: ['auto', 'auto'],
    format: (value) => `${value.toFixed(1)} °C`,
    colorToken: 'colorError'
  },
  {
    metric: 'memoryUsage',
    title: 'Memory',
    domain: [0, 100],
    format: (value) => `${value.toFixed(0)}%`,
    colorToken: 'colorInfo'
  }
]

const GAP: Omit<ChartPoint, 'time'> = {
  batteryPercentage: null,
  wifiSignalStrength: null,
  temperature: null,
  memoryUsage: null,
  chargingRatio: null
}

/** Buckets with a null point inserted after every missing bucket, so lines break over gaps. */
const toChartPoints = ({ buckets, bucketMs }: TelemetryHistory): ChartPoint[] =>
  buckets.flatMap((bucket, index) => {
    const next = buckets[index + 1]
    return next && next.time - bucket.time > bucketMs ? [bucket, { time: bucket.time + bucketMs, ...GAP }] : [bucket]
  })

const formatTime = (time: number) => dayjs(time).format('HH:mm')

export default function TelemetryCharts({ history }: { history: TelemetryHistory }) {
  const { token } = theme.useToken()
  const points = useMemo(() => toChartPoints(history), [history])

  const start = history.to - history.windowMs
  const ticks: number[] = []
  for (let tick = Math.ceil(start / HOUR_MS) * HOUR_MS; tick <= history.to; tick += HOUR_MS) ticks.push(tick)

  return (
    <Row gutter={[16, 16]}>
      {CHARTS.map((chart) => (
        <Col key={chart.metric} xs={24} xl={12}>
          <Card size="small" title={chart.title}>
            <LineChart responsive data={points} syncId="robot-history" style={{ width: '100%', height: 200 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="time"
                type="number"
                scale="time"
                domain={[start, history.to]}
                ticks={ticks}
                tickFormatter={formatTime}
              />
              <YAxis
                domain={chart.domain}
                tickFormatter={chart.metric === 'chargingRatio' ? (value) => `${value * 100}%` : undefined}
                width={50}
              />
              <Tooltip
                labelFormatter={(time) => dayjs(Number(time)).format('YYYY-MM-DD HH:mm')}
                formatter={(value) => [chart.format(Number(value)), chart.title]}
              />
              {chart.reference && (
                <ReferenceLine
                  y={chart.reference.value}
                  stroke={token.colorError}
                  strokeDasharray="4 4"
                  label={{ value: chart.reference.label, position: 'insideTopRight', fill: token.colorError }}
                />
              )}
              <Line
                dataKey={chart.metric}
                type={chart.step ? 'stepAfter' : 'monotone'}
                stroke={token[chart.colorToken]}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </Card>
        </Col>
      ))}
    </Row>
  )
}
