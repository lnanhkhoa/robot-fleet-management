# API

The backend (`backend/app.ts`, uWebSockets.js) listens on `PORT` (default `8080`). The dashboard calls HTTP endpoints through the Next.js rewrite `/api/*` → `http://localhost:8080/api/*` (`frontend/next.config.js`) and opens WebSockets at `WEBSOCKET_URL` (default `ws://localhost:8080`).

Conventions:

- Bodies are JSON. Timestamps are ISO 8601 strings; `history` times are epoch milliseconds.
- Every error response is `{ "errors": string[] }`, each entry `"<field>: <message>"` for validation errors.
- A robot ID matches `^[A-Za-z0-9_-]{1,64}$` (`RobotIdSchema`, `backend/telemetry/validate.ts`).

## WebSocket `/robots?robotId=<id>`

One connection per robot. The upgrade is rejected with `400 robotId query parameter is required` when `robotId` is missing or invalid.

### Robot → server: telemetry

Sent every second by the simulator:

```json
{
  "batteryPercentage": 85.5,
  "wifiSignalStrength": -45,
  "isCharging": false,
  "temperature": 42.3,
  "memoryUsage": 67,
  "timestamp": "2024-01-15T10:30:00.000Z"
}
```

| Field | Type | Rule |
|---|---|---|
| `robotId` | string | Optional; if present it must equal the connection's `robotId` |
| `batteryPercentage` | number | 0–100 |
| `wifiSignalStrength` | number | −100–0 dBm |
| `isCharging` | boolean | |
| `temperature` | number | −50–150 °C |
| `memoryUsage` | number | 0–100 % |
| `timestamp` | string | ISO 8601 datetime with offset |

Unknown fields are dropped. A valid reading is stored, then broadcast to dashboards, then evaluated for battery alerts.

### Server → robot: errors

```json
{ "type": "error", "errors": ["batteryPercentage: Too big: expected number to be <=100"] }
```

Sent for invalid JSON (`message must be valid JSON`) or a reading that fails validation. The reading is not stored.

## WebSocket `/dashboard`

Server → dashboard only. On connect the server sends `initial_robots`, then every message published on the `dashboard` topic.

| `type` | Payload | When |
|---|---|---|
| `initial_robots` | `robots: { robotId, status: "online" \| "offline", latest? }[]` | Once per connection; `latest` is the newest stored reading, absent for a robot connected without data yet |
| `robot_update` | `robotId`, `data` (a validated reading, with `robotId`) | After each reading is stored |
| `robot_connected` | `robotId` | The robot's first open connection |
| `robot_disconnected` | `robotId` | The robot's last connection closed |
| `battery_alert` | `alert` (see [`GET /api/alerts`](#get-apialerts)) | An alert was raised and stored |
| `error` | `errors: string[]` | The fleet snapshot could not be loaded |

Live messages can arrive before `initial_robots`; the client keeps whichever reading is newer (`frontend/src/utils/fleetState.ts`).

## `GET /api/alerts`

Battery alert history, newest first.

| Query | Default | Rule |
|---|---|---|
| `page` | `1` | Integer ≥ 1 |
| `pageSize` | `20` | Integer 1–100 |
| `robotId` | — | Robot ID |
| `type` | — | `low_battery` or `critical_battery` |

`200`:

```json
{
  "items": [
    {
      "id": "6710…",
      "robotId": "00003",
      "type": "low_battery",
      "message": "Robot 00003 is low battery!",
      "streakStart": "2026-10-16T08:00:00.000Z",
      "triggeredAt": "2026-10-16T08:00:00.000Z",
      "reading": { "batteryPercentage": 19.9, "wifiSignalStrength": -61, "isCharging": false, "temperature": 47.2, "memoryUsage": 55 }
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 20
}
```

Errors: `400` invalid query, `500` database failure.

## `GET /api/robots/:robotId/telemetry`

The robot's last 6 hours of readings, averaged into 1-minute buckets, oldest first. Minutes without readings are absent.

`200`:

```json
{
  "robotId": "00001",
  "bucketMs": 60000,
  "windowMs": 21600000,
  "to": 1792137600000,
  "lastTimestamp": 1792137599000,
  "buckets": [
    {
      "time": 1792137540000,
      "count": 60,
      "batteryPercentage": 54.2,
      "wifiSignalStrength": -63.4,
      "temperature": 51.8,
      "memoryUsage": 47.1,
      "chargingRatio": 0
    }
  ]
}
```

- `to`: server time of the query, the end of the window.
- `lastTimestamp`: newest reading included (null if none). A client merging live readings ignores readings at or before it, so none is counted twice.
- `chargingRatio`: share of the bucket's readings with `isCharging`, 0–1.

Errors: `400` invalid robot ID, `500` database failure. An unknown robot returns `200` with empty `buckets`.

## `POST /api/logs`

Stores one chunk of one LogController's lines. The body must not exceed **65,536 bytes**; larger bodies get `413` (checked against `Content-Length` first, then while streaming).

```json
{
  "connectionId": "3f2b8c1e-9a4d-4e7f-8b21-5c6d7e8f9a0b",
  "sourceId": "0b9e…-uuid",
  "startedAt": 1792137000000,
  "isDevMode": false,
  "startIndex": 1200,
  "lines": ["[2026-10-16T08:00:00.000Z|2026-10-16T08:00:00.100Z] 3f2b… - CLICK_BEHAVIOR ROBOT_ONLINE …"]
}
```

| Field | Rule |
|---|---|
| `connectionId` | 1–64 chars; LogController's per-browser ID |
| `sourceId` | UUID of one LogController instance for the life of a page |
| `startedAt` | Epoch ms when that instance started |
| `isDevMode` | `localStorage.dev === 'true'` at send time |
| `startIndex` | Integer ≥ 0; index of `lines[0]` in the source's stream |
| `lines` | At least one string, each ≤ 4096 chars |

Line `startIndex + i` is stored under the unique key `(sourceId, index)`, so a retried or overlapping chunk is safe.

| Status | Body | Meaning |
|---|---|---|
| `201` | `{ "stored": n, "inserted": k }` | At least one line was new |
| `200` | `{ "stored": n, "inserted": 0 }` | Every line was already stored |
| `400` | `{ errors }` | Invalid JSON or schema |
| `413` | `{ errors }` | Body over 64 KB |
| `500` | `{ errors }` | Database failure |

`stored` is always the chunk's line count: after a `2xx`, every line of the chunk is in the database.

## `GET /api/logs/lines`

Stored log lines whose interval starts in `[from, to)`, newest first.

| Query | Default | Rule |
|---|---|---|
| `from`, `to` | — | Required ISO datetimes; `to > from`, window ≤ 24 h |
| `connectionId` | — | One browser |
| `status` | — | One status code, e.g. `CLICK_BEHAVIOR` |
| `page` | `1` | Integer ≥ 1 |
| `pageSize` | `50` | Integer 1–200 |

`200`: `{ items, total, page, pageSize }`, each item `{ id, connectionId, sourceId, index, start, end, statuses, raw? }`. `raw` is present only for lines that do not match LogController's format.

## `GET /api/logs/statuses`

Status counts for the same window filter (`from`, `to`, optional `connectionId`).

`200`:

```json
{ "total": 18000, "statuses": [{ "status": "CLICK_BEHAVIOR", "count": 812 }] }
```

`total` counts lines; each status counts the lines carrying it, once per line, most frequent first.
