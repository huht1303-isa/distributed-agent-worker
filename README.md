# Distributed Agent Worker

A dependency-free Node.js portfolio demonstration of a dispatcher and independent polling workers. It is a standalone, educational implementation of general distributed-systems principles, not a reproduction of any employer or production system. The examples use only synthetic arithmetic and text data.

## What it demonstrates

- Worker enrollment and capability-based routing (`math`, `text`)
- Separate worker sessions, heartbeat expiry, and one active task per worker
- Time-bounded task leases, retry limits, and stale-result rejection
- Idempotent job submission and observable job state
- Local HTTP API with runtime-generated credentials and bounded input
- Deterministic scheduler tests, request-handler integration tests, and an optional real-socket test

## Quick start

Requires Node.js 20 or newer. No dependencies or service accounts are needed.

```sh
npm test
npm run demo
```

To test actual HTTP sockets in an environment that permits local listening, run `npm run test:http`. The default tests exercise the scheduler and request handler without opening sockets.

The default demo uses an in-process transport through the same request handler, so it runs even when socket creation is unavailable. It enrolls two workers with different capabilities, submits two jobs, and waits for their results. Use `npm run demo:http` for the same example over a real loopback HTTP socket. Example output:

```text
{"kind":"sum","state":"succeeded","attempts":1,"result":{"total":20}}
{"kind":"word-count","state":"succeeded","attempts":1,"result":{"words":5}}
Scheduler: {"workers":2,"jobs":{"queued":0,"leased":0,"succeeded":2,"failed":0}}
```

## Run independent processes

Create a **fresh** local token at runtime (do not commit or share the value):

```sh
export DEMO_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
npm start
```

In another local terminal, set `DEMO_TOKEN` to the same temporary value privately, then run a worker:

```sh
npm run worker -- math
```

Submit a synthetic task from a terminal with the same environment variable:

```sh
curl -s http://127.0.0.1:8080/jobs \
  -H "Authorization: Bearer $DEMO_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"sum","payload":{"values":[3,5,8]},"requestKey":"example-1"}'
```

Use the returned `id` with `GET /jobs/<id>` to check status. Start another worker with `npm run worker -- text` for word-count tasks. Stop the processes with Ctrl+C. Remove the temporary environment variable after use.

## Architecture

```mermaid
flowchart LR
  C[Local client] -->|submit / status| D[HTTP dispatcher]
  D --> S[In-memory scheduler]
  W1[Math worker] -->|enroll / heartbeat / claim / complete| D
  W2[Text worker] -->|enroll / heartbeat / claim / complete| D
  S --> Q[Queued and leased jobs]
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for state transitions, invariants, retry behavior, and API routes. See [SECURITY.md](SECURITY.md) for the local-only threat model and limitations.

## Repository layout

| File | Purpose |
| --- | --- |
| `scheduler.mjs` | In-memory worker registry, matching, leases and retry transitions |
| `server.mjs` | Loopback HTTP API, authentication and request bounds |
| `worker.mjs` | Enrollment, polling, completion reporting and reconnect backoff |
| `jobs.mjs` | Validated allowlist of small deterministic jobs |
| `demo.mjs` | Reproducible two-worker example |
| `scheduler.test.mjs` | Deterministic scheduler and fault tests |
| `http.test.mjs` | Request-handler integration and input-boundary tests |
| `memory-transport.mjs` | In-process transport for reproducible tests and the default demo |
| `socket.test.mjs` | Optional real loopback HTTP integration test |

## Scope

This demo uses a single process for coordination and in-memory state. It does not claim production-scale throughput, durability, exactly-once execution, remote-network security, or production deployment. It intentionally does not execute shell commands, fetch repositories, provision external resources, or use real customer data. A production design would require a durable queue, durable idempotency, independently authenticated workers, encrypted transport, lease renewal, rate limiting, and isolation for untrusted workloads.
