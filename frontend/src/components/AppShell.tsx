'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { App, Badge, Layout, Menu, Typography } from 'antd'
import { useFleet, useFleetMessages } from './FleetProvider'
import { useLogShipping } from '../hooks/useLogShipping'
import type { BatteryAlert } from '../types/robot'
import { LogController, useEventCount } from '../utils/eventLog'
import { exportLog } from '../utils/logShipper'

const NAV_ITEMS = [
  { key: '/', label: <Link href="/">Dashboard</Link> },
  { key: '/alerts', label: <Link href="/alerts">Alerts</Link> },
  { key: '/logs', label: <Link href="/logs">Logs</Link> }
]

/** Hosts useLogShipping, whose IndexedDB hook re-renders on every read and write. */
function LogShipping() {
  useLogShipping()
  return null
}

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { isConnected } = useFleet()
  const { notification } = App.useApp()
  const [navClicks, countNavClick] = useEventCount()
  const [alertsShown, countAlertShown] = useEventCount()

  const notify = (alert: BatteryAlert) => {
    const critical = alert.type === 'critical_battery'
    notification[critical ? 'error' : 'warning']({
      key: alert.id,
      title: critical ? 'Critical battery' : 'Low battery',
      description: alert.message,
      // Critical alerts stay until dismissed.
      duration: critical ? 0 : undefined
    })
  }

  useFleetMessages((message) => {
    if (message.type !== 'battery_alert') return
    notify(message.alert)
    countAlertShown()
  })

  return (
    <Layout style={{ minHeight: '100vh' }}>
      {/* AppShell wraps every page, so this runs log shipping once for the whole app. */}
      <LogShipping />
      <Layout.Header style={{ display: 'flex', alignItems: 'center', gap: 24, padding: '0 24px' }}>
        <Typography.Title level={3} style={{ color: 'white', margin: 0, whiteSpace: 'nowrap' }}>
          🤖 Robot Fleet Dashboard
        </Typography.Title>
        <Menu
          theme="dark"
          mode="horizontal"
          // Robot detail pages belong to the dashboard.
          selectedKeys={[pathname.startsWith('/robots/') ? '/' : pathname]}
          items={NAV_ITEMS}
          onClick={countNavClick}
          style={{ flex: 1, minWidth: 0 }}
        />
        {/* Event counts for LogController (Q4): kept in the DOM, not shown. */}
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <span style={{ color: 'white' }}>
            Nav clicks: <LogController exportLog={exportLog}>{navClicks}</LogController>
          </span>
          <span style={{ color: 'white' }}>
            Alerts shown: <LogController exportLog={exportLog}>{alertsShown}</LogController>
          </span>
        </div>
        <Badge
          status={isConnected ? 'success' : 'error'}
          text={<span style={{ color: 'white' }}>{isConnected ? 'Live' : 'Reconnecting…'}</span>}
        />
      </Layout.Header>
      <Layout.Content style={{ padding: 24 }}>{children}</Layout.Content>
    </Layout>
  )
}
