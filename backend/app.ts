import 'dotenv/config'
import { App, type HttpResponse, type WebSocket } from 'uWebSockets.js'
import qs from 'node:querystring'
import { connectDB, models } from './database/index'
import { RobotIdSchema, validateTelemetry } from './telemetry/validate'
import { loadFleetSnapshot } from './telemetry/fleetSnapshot'
import { AlertQuerySchema, BatteryAlertMonitor, listBatteryAlerts } from './telemetry/batteryAlerts'
import { loadTelemetryHistory } from './telemetry/history'
import { LogBatchSchema, MAX_LOG_PAYLOAD_BYTES, storeLogBatch } from './logs/clientLogs'
import { LogLinesQuerySchema, LogStatusQuerySchema, countLogStatuses, listLogLines } from './logs/logQueries'
import type { z } from 'zod'

interface RobotUserData {
  robotId: string
}

interface DashboardUserData {
  closed?: boolean
}

const PORT = Number(process.env.PORT) || 8080
const DASHBOARD_TOPIC = 'dashboard'

// robotId -> open connection count; a robot is online while its count > 0.
const onlineRobots = new Map<string, number>()
const batteryAlerts = new BatteryAlertMonitor()

const broadcastToDashboards = (message: object) => {
  app.publish(DASHBOARD_TOPIC, JSON.stringify(message))
}

/** Ends `res` with a JSON body unless the client already aborted it (see `res.onAborted`). */
const sendJson = (res: HttpResponse, aborted: { value: boolean }, status: string, body: unknown) => {
  if (aborted.value) return
  res.cork(() => {
    res.writeStatus(status).writeHeader('Content-Type', 'application/json').end(JSON.stringify(body))
  })
}

/**
 * Buffers the request body; resolves null as soon as it exceeds `maxBytes`.
 * Must be called synchronously in the route handler, before any await.
 */
const readBody = (res: HttpResponse, maxBytes: number) =>
  new Promise<Buffer | null>((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    res.onData((chunk, isLast) => {
      if (size > maxBytes) return
      size += chunk.byteLength
      if (size > maxBytes) {
        resolve(null)
        return
      }
      // uWS reuses `chunk` after this callback returns, so copy it.
      chunks.push(Buffer.from(chunk.slice(0)))
      if (isLast) resolve(Buffer.concat(chunks))
    })
  })

/**
 * GET route body: validates the query string with `schema`, then answers with `load`'s result
 * as JSON (400 on an invalid query, 500 when `load` fails).
 */
const answerQuery =
  <S extends z.ZodType>(schema: S, load: (query: z.output<S>) => Promise<unknown>, description: string) =>
  (res: HttpResponse, req: { getQuery: () => string | undefined }) => {
    const aborted = { value: false }
    res.onAborted(() => {
      aborted.value = true
    })

    const query = schema.safeParse(qs.parse(req.getQuery() ?? ''))
    if (!query.success) {
      const errors = query.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      sendJson(res, aborted, '400 Bad Request', { errors })
      return
    }

    load(query.data).then(
      (body) => sendJson(res, aborted, '200 OK', body),
      (error) => {
        console.error(`Failed to ${description}:`, error)
        sendJson(res, aborted, '500 Internal Server Error', { errors: [`failed to ${description}`] })
      }
    )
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

      try {
        for (const alert of await batteryAlerts.observe(result.value)) {
          broadcastToDashboards({ type: 'battery_alert', alert })
        }
      } catch (error) {
        console.error(`Failed to evaluate battery alerts for robot ${robotId}:`, error)
      }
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
  .ws<DashboardUserData>('/dashboard', {
    message: (ws, message) => {
      try {
        const data = JSON.parse(Buffer.from(message).toString())
        // TODO: Handle dashboard-specific messages
        console.log('Dashboard message:', data)
      } catch (error) {
        console.error('Error processing dashboard message:', error)
      }
    },

    open: async (ws) => {
      // uWS throws on any access to a socket that closed during the await, so keep the
      // userData object (flagged by `close`) instead of re-reading it from `ws`.
      const userData = ws.getUserData()
      ws.subscribe(DASHBOARD_TOPIC)
      console.log('Dashboard client connected')

      let message: string
      try {
        message = JSON.stringify({ type: 'initial_robots', robots: await loadFleetSnapshot(onlineRobots) })
      } catch (error) {
        console.error('Failed to load fleet snapshot:', error)
        message = JSON.stringify({ type: 'error', errors: ['failed to load fleet snapshot'] })
      }
      if (!userData.closed) ws.send(message)
    },

    close: (ws) => {
      ws.getUserData().closed = true
      console.log('Dashboard client disconnected')
    }
  })
  .get('/api/alerts', answerQuery(AlertQuerySchema, listBatteryAlerts, 'list alerts'))
  .get('/api/logs/lines', answerQuery(LogLinesQuerySchema, listLogLines, 'list log lines'))
  .get('/api/logs/statuses', answerQuery(LogStatusQuerySchema, countLogStatuses, 'count log statuses'))
  .get('/api/robots/:robotId/telemetry', (res, req) => {
    const aborted = { value: false }
    res.onAborted(() => {
      aborted.value = true
    })

    const robotId = RobotIdSchema.safeParse(req.getParameter(0))
    if (!robotId.success) {
      sendJson(res, aborted, '400 Bad Request', { errors: ['robotId: invalid'] })
      return
    }

    loadTelemetryHistory(robotId.data).then(
      (history) => sendJson(res, aborted, '200 OK', history),
      (error) => {
        console.error(`Failed to load telemetry history for robot ${robotId.data}:`, error)
        sendJson(res, aborted, '500 Internal Server Error', { errors: ['failed to load telemetry history'] })
      }
    )
  })
  .post('/api/logs', (res, req) => {
    const aborted = { value: false }
    res.onAborted(() => {
      aborted.value = true
    })

    const tooLarge = { errors: [`payload must not exceed ${MAX_LOG_PAYLOAD_BYTES} bytes`] }
    if (Number(req.getHeader('content-length')) > MAX_LOG_PAYLOAD_BYTES) {
      sendJson(res, aborted, '413 Payload Too Large', tooLarge)
      return
    }

    readBody(res, MAX_LOG_PAYLOAD_BYTES)
      .then(async (body) => {
        if (!body) {
          sendJson(res, aborted, '413 Payload Too Large', tooLarge)
          return
        }

        let payload: unknown
        try {
          payload = JSON.parse(body.toString())
        } catch {
          sendJson(res, aborted, '400 Bad Request', { errors: ['body must be valid JSON'] })
          return
        }

        const batch = LogBatchSchema.safeParse(payload)
        if (!batch.success) {
          const errors = batch.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          sendJson(res, aborted, '400 Bad Request', { errors })
          return
        }

        const result = await storeLogBatch(batch.data)
        // 200 when every line was already stored (a retried chunk), 201 when any line is new.
        sendJson(res, aborted, result.inserted > 0 ? '201 Created' : '200 OK', result)
      })
      .catch((error) => {
        console.error('Failed to store client logs:', error)
        sendJson(res, aborted, '500 Internal Server Error', { errors: ['failed to store logs'] })
      })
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
