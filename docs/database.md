# Database schema

MongoDB 7 (`docker-compose.yml`), database `robot-fleet`, accessed through Mongoose (`backend/database/`). Connection string: `DATABASE_URL` in `backend/.env` (default `mongodb://localhost:27017/robot-fleet`). Right after connecting, `connectDB` waits for the unique indexes of `battery_alerts` and `client_log_lines`, which the server relies on for de-duplication.

```mermaid
erDiagram
    robot_telemetry }o--|| ROBOT : "robotId"
    battery_alerts }o--|| ROBOT : "robotId"
    client_log_lines }o--|| BROWSER : "connectionId"
    robot_telemetry {
        string robotId
        number batteryPercentage
        number wifiSignalStrength
        bool isCharging
        number temperature
        number memoryUsage
        date timestamp
    }
    battery_alerts {
        string robotId
        string type
        string message
        date streakStart
        date triggeredAt
        object reading
    }
    client_log_lines {
        string connectionId
        string sourceId
        number index
        date start
        date end
        string_array statuses
        string raw
        bool isDevMode
        date sourceStartedAt
        date receivedAt
    }
```

There is no robot collection: a robot exists once it has connected or reported, and online status lives in server memory (see [architecture](architecture.md#online-status)).

## `robot_telemetry`

One document per valid reading (`models/RobotTelemetry.ts`), written by the `/robots` WebSocket handler.

| Field | Type | Notes |
|---|---|---|
| `robotId` | string | From the connection, not the payload |
| `batteryPercentage` | number | 0–100 |
| `wifiSignalStrength` | number | −100–0 dBm |
| `isCharging` | boolean | |
| `temperature` | number | °C |
| `memoryUsage` | number | 0–100 % |
| `timestamp` | Date | The robot's own timestamp |

| Index | Serves |
|---|---|
| `{ robotId: 1, timestamp: -1 }` | 6-hour history (`$match` robot + time range), latest reading per robot (fleet snapshot), low-battery streak lookup |

Every query on this collection filters by `robotId` first and sorts or ranges on `timestamp`, so one compound index covers all of them.

## `battery_alerts`

One document per raised alert (`models/BatteryAlert.ts`).

| Field | Type | Notes |
|---|---|---|
| `robotId` | string | |
| `type` | `low_battery` \| `critical_battery` | |
| `message` | string | `Robot {ID} is low battery!` / `Robot {ID} will be shut down soon!` |
| `streakStart` | Date | Timestamp of the first reading of the low-battery streak |
| `triggeredAt` | Date | Timestamp of the reading that raised the alert |
| `reading` | object | The metrics of that reading (`batteryPercentage`, `wifiSignalStrength`, `isCharging`, `temperature`, `memoryUsage`) |

| Index | Serves |
|---|---|
| unique `{ robotId: 1, type: 1, streakStart: 1 }` | "Notify once per streak": a second insert for the same streak fails with a duplicate key, including after a server restart |
| `{ triggeredAt: -1 }` | Alert history across the fleet, newest first |
| `{ robotId: 1, triggeredAt: -1 }` | Alert history filtered by robot |

A streak is a run of readings with battery < 20 % and not charging; it ends on a reading with battery ≥ 20 % or charging. Storing `streakStart` turns the reset rule into data: a new streak has a new key, so both alerts can fire again.

## `client_log_lines`

One document per LogController line received through `POST /api/logs` (`models/ClientLogLine.ts`).

| Field | Type | Notes |
|---|---|---|
| `connectionId` | string | LogController's per-browser ID (stored in its `localStorage`) |
| `sourceId` | string | UUID of one LogController instance for the life of a page |
| `index` | number | Position of the line in that source's stream |
| `start`, `end` | Date \| null | The line's `[start\|end]` interval; null if the line could not be parsed |
| `statuses` | string[] | Status codes in line order, duplicates kept |
| `raw` | string? | The original line, kept only when the fields above cannot rebuild it exactly |
| `isDevMode` | boolean | |
| `sourceStartedAt` | Date | When the source started logging |
| `receivedAt` | Date | When the server stored the chunk |

| Index | Serves |
|---|---|
| unique `{ sourceId: 1, index: 1 }` | Idempotent ingestion: a retried or overlapping chunk inserts only the missing lines |
| `{ start: 1 }` | Time-window queries across all browsers (`/api/logs/lines`, `/api/logs/statuses`) |
| `{ connectionId: 1, start: 1 }` | The same, for one browser |

Lines are parsed instead of stored as text so the logs page can filter by time and status. The original text stays reproducible: `formatLogLine` rebuilds it from the fields, or returns `raw` when parsing would lose something (unexpected format, another connection's ID, non-canonical timestamps). "Capture completely" therefore holds for every line, not only well-formed ones.

## Growth

| Collection | Rate (5 simulated robots) |
|---|---|
| `robot_telemetry` | 5 docs/s, about 432,000/day |
| `client_log_lines` | 10 docs/s per mounted LogController |
| `battery_alerts` | At most 2 per low-battery streak |

No collection has a retention policy yet; see [architecture](architecture.md#technical-considerations).
