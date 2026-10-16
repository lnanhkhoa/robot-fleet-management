import 'dotenv/config'
import { App, type WebSocket } from 'uWebSockets.js'
import qs from 'node:querystring'
import { connectDB, models } from './database/index'
import { RobotIdSchema, validateTelemetry } from './telemetry/validate'

interface RobotUserData {
  robotId: string
}

const PORT = Number(process.env.PORT) || 8080
const DASHBOARD_TOPIC = 'dashboard'

// robotId -> open connection count; a robot is online while its count > 0.
const onlineRobots = new Map<string, number>()

const broadcastToDashboards = (message: object) => {
  app.publish(DASHBOARD_TOPIC, JSON.stringify(message))
}

const app = App()
  .ws<RobotUserData>('/robots', {
    // Robot WebSocket connection handler
    message: async (ws, message) => {
      const { robotId } = ws.getUserData()
      // uWS reuses `message` after this callback returns; decode before any await.
      const raw = Buffer.from(message).toString()

      let payload: unknown
      try {
        payload = JSON.parse(raw)
      } catch {
        ws.send(JSON.stringify({ type: 'error', errors: ['message must be valid JSON'] }))
        return
      }

      const result = validateTelemetry(payload, robotId)
      if (!result.ok) {
        console.warn(`Rejected data from robot ${robotId}:`, result.errors)
        ws.send(JSON.stringify({ type: 'error', errors: result.errors }))
        return
      }

      try {
        await models.RobotTelemetry.create(result.value)
      } catch (error) {
        // The socket may already be closed here, so only log.
        console.error(`Failed to store data from robot ${robotId}:`, error)
        return
      }

      broadcastToDashboards({ type: 'robot_update', robotId, data: result.value })
    },

    open: (ws) => {
      const { robotId } = ws.getUserData()
      const connections = (onlineRobots.get(robotId) ?? 0) + 1
      onlineRobots.set(robotId, connections)
      console.log(`Robot ${robotId} connected`)
      if (connections === 1) {
        broadcastToDashboards({ type: 'robot_connected', robotId })
      }
    },

    upgrade: (res, req, context) => {
      const query = qs.parse(req.getQuery() ?? '')
      const robotIdResult = RobotIdSchema.safeParse(Array.isArray(query.robotId) ? query.robotId[0] : query.robotId)
      if (!robotIdResult.success) {
        res.writeStatus('400 Bad Request').end('robotId query parameter is required')
        return
      }
      const robotId = robotIdResult.data

      const upgradeAborted = { aborted: false }
      const secWebSocketKey = req.getHeader('sec-websocket-key')
      const secWebSocketProtocol = req.getHeader('sec-websocket-protocol')
      const secWebSocketExtensions = req.getHeader('sec-websocket-extensions')

      setTimeout(async () => {
        if (upgradeAborted.aborted) return
        res.cork(async () => {
          res.upgrade<RobotUserData>(
            {
              robotId
            },
            secWebSocketKey,
            secWebSocketProtocol,
            secWebSocketExtensions,
            context
          )
        })
      }, 300)

      res.onAborted(() => {
        upgradeAborted.aborted = true
      })
    },

    close: (ws: WebSocket<RobotUserData>) => {
      const { robotId } = ws.getUserData()
      const connections = (onlineRobots.get(robotId) ?? 1) - 1
      console.log(`Robot ${robotId} disconnected`)
      if (connections > 0) {
        onlineRobots.set(robotId, connections)
        return
      }
      onlineRobots.delete(robotId)
      broadcastToDashboards({ type: 'robot_disconnected', robotId })
    }
  })
  .ws('/dashboard', {
    message: (ws, message) => {
      try {
        const data = JSON.parse(Buffer.from(message).toString())
        // TODO: Handle dashboard-specific messages
        console.log('Dashboard message:', data)
      } catch (error) {
        console.error('Error processing dashboard message:', error)
      }
    },

    open: (ws) => {
      ws.subscribe(DASHBOARD_TOPIC)
      console.log('Dashboard client connected')
    },

    close: () => {
      console.log('Dashboard client disconnected')
    }
  })
  .listen(PORT, (token) => {
    if (token) {
      console.log(`🚀 Robot Fleet Server listening on port ${PORT}`)
    } else {
      console.log('❌ Failed to listen on port', PORT)
      process.exit(1)
    }
  })

// Initialize database connection
connectDB().catch(console.error)

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n📛 Shutting down server...')
  process.exit(0)
})

export default app
