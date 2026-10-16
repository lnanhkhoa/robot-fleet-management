import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import { App, ConfigProvider } from 'antd'
import { AntdRegistry } from '@ant-design/nextjs-registry'
import AppShell from '../components/AppShell'
import FleetProvider from '../components/FleetProvider'
import './globals.css'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Robot Fleet Dashboard',
  description: 'Real-time robot fleet management and monitoring dashboard'
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <AntdRegistry>
          <ConfigProvider
            theme={{
              token: {
                colorPrimary: '#1890ff',
                borderRadius: 6
              }
            }}
          >
            <App>
              <FleetProvider>
                <AppShell>{children}</AppShell>
              </FleetProvider>
            </App>
          </ConfigProvider>
        </AntdRegistry>
      </body>
    </html>
  )
}
