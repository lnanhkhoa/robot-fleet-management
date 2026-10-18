# Robot Fleet Management Dashboard

Real-time robot fleet dashboard: Node.js + uWebSockets.js backend, MongoDB, Next.js frontend.

**Video walkthrough (about 3 min):** approach, the three key design decisions, and the dashboard in action.

https://github.com/user-attachments/assets/6ff7125e-79f4-455d-afc2-5bfc26f6f1d1

Detailed documentation lives in [`docs/`](docs):

- [API](docs/api.md): WebSocket messages and HTTP endpoints, with request/response examples
- [Database schema](docs/database.md): collections, fields, indexes and why each exists
- [Architecture](docs/architecture.md): data flow per question, alert and log-shipping design, technical considerations

## Run

Requires [Bun](https://bun.sh), Node.js 18+ (the backend scripts run on `tsx`), and Docker (or a local MongoDB). Run the last three commands in separate terminals from the repo root.

```bash
docker compose up -d mongodb
echo "DATABASE_URL=mongodb://localhost:27017/robot-fleet" > backend/.env

cd backend && bun install && bun run dev       # API + WebSocket on :8080
cd backend && bun run simulator                # 5 robots, 1 reading/s each
cd frontend && bun install && bun run dev      # http://localhost:3000
```

## Test

Unit tests run on [Vitest](https://vitest.dev) and need no MongoDB (the backend alert tests use in-memory models).

```bash
cd backend  && bun run test && bun run typecheck
cd frontend && bun run test && bunx tsc --noEmit && bun run build
```

| Suite | Covers |
|---|---|
| `backend/telemetry/validate.test.ts` | Telemetry validation: ranges, missing fields, robotId matching |
| `backend/telemetry/batteryAlerts.test.ts` | Low/critical alerts: once per streak, 5-minute threshold, reset, restart de-duplication |
| `backend/logs/clientLogs.test.ts` | LogController line parsing and exact reconstruction |
| `frontend/src/utils/fleetState.test.ts` | Fleet reducer: out-of-order updates, snapshot merge, online/offline |
| `frontend/src/utils/telemetryHistory.test.ts` | Live readings merged into 1-minute buckets and the 6-hour window |

Manual scenarios:

| Scenario | Expected |
|---|---|
| Open `/` with the simulator running | 5 robots online, metrics update every second |
| Stop the simulator | Robots turn offline, keeping their last reading |
| Robot not charging drops below 20% | One warning toast "Robot {ID} is low battery!", listed in `/alerts` |
| Stays low for 5 minutes | Error toast "Robot {ID} will be shut down soon!" |
| Click a robot | `/robots/<id>` shows status and live 6-hour charts |
| Use the app for 30 minutes | Logs are sent via `POST /api/logs` and listed in `/logs` |

```bash
curl "localhost:8080/api/alerts?pageSize=5"
curl "localhost:8080/api/robots/00001/telemetry"
```

## API

Full reference: [docs/api.md](docs/api.md).

| Endpoint | Description |
|---|---|
| `WS /robots?robotId=<id>` | Robots send telemetry. Invalid messages get `{ type: "error", errors }`; missing `robotId` → `400` |
| `WS /dashboard` | Pushes `initial_robots`, `robot_connected`, `robot_disconnected`, `robot_update`, `battery_alert` |
| `GET /api/alerts?page&pageSize&robotId&type` | Alert history, newest first → `{ items, total, page, pageSize }` |
| `GET /api/robots/:robotId/telemetry` | Last 6 hours in 1-minute averages → `{ buckets, lastTimestamp, ... }` |
| `POST /api/logs` | One LogController chunk, ≤ 64 KB → `201`/`200` (already stored), `400`, `413` |
| `GET /api/logs/lines?from&to` | Stored log lines in a window of at most 24 h |
| `GET /api/logs/statuses?from&to` | Status counts in a window of at most 24 h |

## Database

Full schema: [docs/database.md](docs/database.md).

| Collection | Content | Indexes |
|---|---|---|
| `robot_telemetry` | One valid reading | `{ robotId, timestamp: -1 }` |
| `battery_alerts` | One raised alert, with the reading that raised it | unique `{ robotId, type, streakStart }`; `{ triggeredAt: -1 }`; `{ robotId, triggeredAt: -1 }` |
| `client_log_lines` | One LogController line, parsed into `start`, `end`, `statuses` | unique `{ sourceId, index }`; `{ start }`; `{ connectionId, start }` |

## Architecture

Details and technical considerations: [docs/architecture.md](docs/architecture.md).

![Architecture](docs/architecture.png)

- Each reading is validated (zod), stored, then broadcast, so dashboards match the database.
- Alerts are evaluated on the server using robot timestamps; the unique index keeps one alert per low-battery streak, even across restarts.
- History is aggregated by MongoDB into at most 360 points per metric; the detail page merges live readings into the current minute.
- Logs are buffered in IndexedDB every second and sent every 30 minutes; the unique `{ sourceId, index }` index makes retries safe.
- Limits: online state lives in one process (scaling out needs shared state such as Redis), and telemetry has no retention policy.
