# Architecture

```mermaid
flowchart LR
    SIM["Robot simulator<br/>(ws client, 1 reading/s per robot)"] -- "WS /robots" --> SRV
    subgraph SRV["Backend: uWebSockets.js (backend/app.ts)"]
        VAL["validate (zod)"] --> STORE["store reading"] --> PUB["publish 'dashboard'"]
        STORE --> ALERT["BatteryAlertMonitor"]
        HTTP["HTTP /api/*"]
    end
    SRV <--> DB[(MongoDB)]
    PUB -- "WS /dashboard" --> FP
    ALERT -- "battery_alert" --> FP
    subgraph WEB["Frontend: Next.js 16 (client components)"]
        FP["FleetProvider<br/>(one socket, fleet state)"] --> PAGES["/  · /robots/:id · /alerts · /logs"]
        LC["LogController ×4"] --> IDB[("IndexedDB outbox")]
    end
    PAGES -- "fetch /api (Next rewrite)" --> HTTP
    IDB -- "POST /api/logs every 30 min" --> HTTP
```

## Layout

| Path | Responsibility |
|---|---|
| `backend/app.ts` | uWS routes: `/robots`, `/dashboard` WebSockets and `/api/*` HTTP; online-robot tracking |
| `backend/telemetry/` | Reading validation, fleet snapshot, 6-hour history, battery alert monitor |
| `backend/logs/` | `POST /api/logs` ingestion and log queries |
| `backend/database/` | Connection and Mongoose models ([schema](database.md)) |
| `frontend/src/components/` | `FleetProvider` (dashboard socket), `AppShell`, `RobotTable`, `TelemetryCharts` |
| `frontend/src/app/` | Pages: dashboard, robot detail, alerts, logs |
| `frontend/src/utils/` | Pure logic (`fleetState`, `telemetryHistory`, `batteryAlerts`) and log shipping (`eventLog`, `logShipper`, `logOutbox`) |
| `frontend/src/hooks/` | `useWebSocket`, `useFetchJson`, `useIndexedDB`, `useLogShipping` |

Domain logic lives in modules with no framework dependency (`validate`, `BatteryAlertMonitor`, `fleetReducer`, `mergeReading`, `parseLogLine`), which is what the Vitest suites cover.

## Q1: ingestion

1. The upgrade validates `robotId` from the query string and binds it to the socket; payloads cannot claim another robot's ID.
2. Each message is parsed and validated with zod; failures go back to the robot as `{ type: "error" }` and are not stored.
3. The reading is stored, **then** published to the `dashboard` topic. Dashboards therefore never show a reading the database does not have, and the history query and live stream agree.
4. uWS reuses the message buffer after the callback returns, so it is decoded before the first `await`.

uWS pub/sub (`app.publish`) fans out to every dashboard in native code; the server keeps no list of client sockets.

### Online status

`onlineRobots` maps `robotId` → open connection count. `robot_connected` is broadcast on the first connection and `robot_disconnected` on the last close, so a robot reconnecting before its old socket closes never flickers offline. The fleet snapshot reads this map after its database query finishes, so the status it sends is current at send time.

## Q2: dashboard and alerts

- **One socket per tab.** `FleetProvider` (in the root layout) owns the `/dashboard` WebSocket and reconnects after 3 s. Pages read fleet state from context and subscribe to raw messages with `useFleetMessages`; navigating does not reconnect.
- **Snapshot + live merge.** The socket subscribes before the snapshot query runs, so a live update may arrive before `initial_robots`. `fleetReducer` keeps a robot's `latest` only moving forward in time, and keeps robots seen live but missing from the snapshot.
- **Alerts on the server.** Alerts are evaluated where readings are stored, from the robots' own timestamps, not in each browser. Every open dashboard gets the same alert once, alerts survive a page reload (`/alerts`), and "5 consecutive minutes" does not depend on a tab staying open.

### Alert algorithm (`BatteryAlertMonitor`)

```mermaid
stateDiagram-v2
    [*] --> Healthy
    Healthy --> Low: battery < 20% and not charging / raise low_battery
    Low --> Critical: streak ≥ 5 min / raise critical_battery
    Low --> Healthy: battery ≥ 20% or charging
    Critical --> Healthy: battery ≥ 20% or charging
```

- Readings of one robot are evaluated strictly in arrival order through a per-robot promise queue; readings older than the last one seen are ignored.
- The streak start is kept in memory. After a restart the first low reading looks it up in `robot_telemetry` (first reading after the last healthy one), so a streak that began before the restart still reaches critical on time.
- Each alert is inserted with its `streakStart`; the unique index turns a repeat into a duplicate-key error, which the monitor treats as "already raised". That is what makes "notify once" hold across restarts. A failed insert (other than a duplicate) is retried on the next reading.

## Q3: robot detail

- `GET /api/robots/:id/telemetry` aggregates in MongoDB (`$dateTrunc` to the minute, `$avg` per metric): at most 360 points per metric however many readings exist, and no raw readings cross the network.
- The page subscribes to live messages **before** fetching history and buffers readings until the history arrives. `mergeReading` folds them in, skipping any at or before the response's `lastTimestamp`, so a reading is never counted twice or lost in the gap between query and subscription.
- Live readings update the current minute's running average, open a new bucket at the minute boundary, and slide the 6-hour window. Gaps in reporting break the chart line instead of being interpolated.

## Q4: LogController and log shipping

`LogController` is treated as vendor code and not modified. Two of its behaviours shape the integration:

| Vendor behaviour | Consequence | Handling |
|---|---|---|
| Its effect depends on an inline function, so it re-runs on every render, and each run starts a `setInterval` that is never cleared | Every re-render adds another 10 lines/s | `eventLog.tsx` wraps it in `memo`; `exportLog` is module-level and the count label (`useEventCount`) never changes identity, so it renders once per mount |
| Lines accumulate in an array it owns (`ctx.sink.entries`) | Lines are lost when the tab closes | Drained into IndexedDB every second |

Event counts: `useEventCount` returns a stable label element that renders the current count via `useSyncExternalStore`, so incrementing re-renders only the label, not the LogController. Instances: nav clicks and alerts shown (`AppShell`), robot opens and table sort/filter changes (`RobotTable`).

```mermaid
sequenceDiagram
    participant LC as LogController (×N)
    participant SH as logShipper
    participant IDB as IndexedDB outbox
    participant API as POST /api/logs
    loop every 1 s, and on pagehide / hidden
        SH->>LC: take buffered lines
        SH->>IDB: append (source, startIndex, lines)
        SH->>LC: remove the persisted lines
    end
    loop every 30 min (any tab, Web Lock)
        SH->>IDB: read every source record
        loop chunks ≤ 64 KB
            SH->>API: { sourceId, startIndex, lines }
            API-->>SH: { stored }
            SH->>IDB: delete lines before startIndex + stored
        end
    end
```

- **Durability.** Lines leave LogController's buffer only after their IndexedDB write succeeds, and leave IndexedDB only after the server confirms them. A closed tab loses at most the last second; its outbox is shipped by the next flush from any tab.
- **30-minute cadence across tabs.** The last flush time is shared in `localStorage`, and the flush runs under `navigator.locks`, so several tabs flush once per interval, never in parallel.
- **64 KB.** `chunkSize` measures the UTF-8 size of the exact JSON body, with a worst-case envelope, before adding each line.
- **Exactly once.** Each line has a stable `(sourceId, index)`; the server inserts unordered and skips duplicates, so a retry after a timeout or crash stores nothing twice.

## Technical considerations

Known limits and the intended next steps:

| Area | Current state | Next step |
|---|---|---|
| Retention | `robot_telemetry` and `client_log_lines` grow without bound (~432k readings/day for 5 robots) | TTL index, or a MongoDB time-series collection for telemetry |
| Horizontal scaling | Online status and alert streaks live in one process | Shared state (e.g. Redis) and pub/sub across instances, or partition robots per instance |
| Robot clocks | Readings are ordered by the robot's timestamp; one far-future timestamp would stall that robot's alerts and dashboard row | Reject timestamps too far from server time |
| Outbox writes | Each persist rewrites the source's whole IndexedDB record; cost grows over the 30-minute interval | One record per persisted batch, deleted by key range |
| Vendor intervals | LogController never clears its interval, so each unmount leaves a source generating lines | Keep instances mounted, or report to the vendor |
| Security | No authentication on robot sockets or HTTP endpoints; `/api/logs` accepts any client | Robot tokens on upgrade, auth and rate limiting on HTTP |
| Simulator | Robots start charging at ≤ 15 %, so a streak lasts ~50 s and `critical_battery` never fires naturally | A simulator option to disable auto-charging for demos |
