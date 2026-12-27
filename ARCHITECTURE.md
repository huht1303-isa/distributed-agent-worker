# Architecture and design notes

## Components

- **Dispatcher:** a small HTTP adapter bound to IPv4 loopback. It verifies the runtime bearer token, bounds JSON bodies, and maps requests to scheduler operations.
- **Scheduler:** authoritative single-process state machine. Synchronous mutations make claims atomic within this process; it is not a distributed consensus system.
- **Worker:** a separate polling client with a runtime session, capability labels, one active job slot, periodic heartbeat during polling, and bounded backoff after request failures.
- **Job handlers:** fixed, validated functions (`sum` and `word-count`). No generic command or script execution.

The default example uses an in-process adapter that drives the same HTTP handler without opening a listening socket. Independent processes use the loopback HTTP server.

## Job lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued: validated submission
  queued --> leased: matching worker claims
  leased --> succeeded: active lease reports success
  leased --> queued: expiry or failure with retries left
  leased --> failed: expiry or failure at attempt limit
  succeeded --> [*]
  failed --> [*]
```

Each claim creates a fresh random lease token. A successful completion requires both the matching worker session and the active lease token. When a lease expires or a worker heartbeat becomes stale, the next scheduler operation sweeps expired records. A recovered job may execute more than once: the demo provides at-least-once retry behavior, not exactly-once execution.

## Invariants

1. A job has at most one active lease in this scheduler.
2. A worker can hold at most one job lease; capability labels restrict matching.
3. The attempt counter increases on each claim and is bounded by `maxAttempts`.
4. A stale completion cannot replace the result of a newer attempt.
5. Reusing a request key with the same validated input returns the original job; a conflicting request is rejected.
6. Status responses omit session credentials, lease tokens, and original input payloads.

## Local HTTP API

Every endpoint requires the runtime bearer token. Worker actions additionally require `X-Worker-Session`, obtained during enrollment.

| Method | Endpoint | Function |
| --- | --- | --- |
| POST | `/workers` | Register supported capabilities |
| POST | `/workers/:id/heartbeat` | Refresh the worker registration |
| POST | `/workers/:id/claim` | Claim one compatible job or return no job |
| POST | `/workers/:id/complete` | Report a lease-bound outcome |
| POST | `/jobs` | Submit a validated job; optional request key |
| GET | `/jobs/:id` | Inspect job status |
| GET | `/health` | Inspect aggregate worker and job counts |

## Trade-offs and next steps

The scheduler scans in-memory maps to keep the example readable. Claim and expiry checks are O(number of retained jobs + workers); status and submission also sweep for expiry. Hard worker/job limits bound record count, but no automatic job archival is provided. A restart discards jobs, worker sessions, and request keys. A production implementation should provide indexed queues, persistent storage, lease renewal for long-running tasks, independent worker credentials, authorization boundaries, encrypted transport, telemetry and workload isolation. Those features are intentionally outside this demonstration.
