# Pulsar Engine — Complete Technical Guide

> **Version:** 1.0 (Generated from source code analysis)  
> **Target:** `packages/core`  
> **Excludes:** `tests/`, `builds/`, `dist/`, generated outputs

---

## 1. System Overview & Architecture

### 1.1 What Is Pulsar?

Pulsar is a **Bun-native, distributed queue and multi-runtime execution engine** built for high-throughput job processing across heterogeneous runtimes. It unifies:

| Layer | Responsibility |
|-------|----------------|
| **Runtimes** (`runtimes/`) | Execute tick loops in three modes: `PERSISTENT` (long-running Node/Bun process), `SERVERLESS_VM` (AWS Lambda, Cloud Run, containers), `V8_ISOLATE` (Cloudflare Workers, Supabase Edge, Deno Deploy) |
| **Server** (`server/`) | HTTP entry point (`PulsarRequestHandler`) that validates fencing tokens, acquires Redis/Postgres locks, and boots the engine per request |
| **Core Services** (`service/`) | `Pulsar` orchestrator, `ConfigurationStore` (live config + validation), `SwarmBudgetTracker` (global concurrency/job budgets), `PulsarEventBus` (typed event hub), `IsolateInstance` (V8 isolate lifecycle) |
| **Execution Modules** (`modules/`) | `Queue.module` (pgmq send/read/ack), `Scheduler.module` (profile-driven tick timing), `Tick.module` (worker dispatch + budget claim), `TickController.module` (tick lifecycle, cycle limits, health checks) |
| **Finite State Machines** (`fsm/`) | `CentralStateMachineRegistry` + domain FSMs: `EngineFSM`, `QueueFSM`, `ExecutionProfileFSM`, `StorageFSM`, `CircuitBreakerFSM` |
| **Cluster** (`cluster/`) | `Nebula` placeholder for future multi-node coordination (handshake, lease, partition assignment) |
| **Storage & Scripts** (`storage/`, `scripts/`) | `PulsarUnifiedStorage` abstracts `PostgresDriver` + `RedisDriver`; repositories (`PostgresQueueRepository`, `RedisQueueRepository`, `PostgresEngineOperationRepository`) execute **atomic Lua scripts** (Redis) or **advisory-locked transactions** (Postgres) for locks, budgets, worker registration, wake-ups, dead-run evaluation |
| **Subsystems** (`subsys/`) | `PulsarClock` (budget + watchdog), `DeferredTickEvaluator` (safe future scheduling), `ExecutionProfileSwitcher` (idle↔active profile transitions), `RuntimeCacheStorage` (in-memory KV + lists), `RuntimeEventBridge` (PG_NOTIFY / POLLING / WEBHOOK triggers), `EventSubscriptionModule` (wires events to handlers) |
| **Networking & Monitoring** (`network/`, `monitoring/`) | `UnifiedTransportManager` (HTTP + WebSocket drivers + `Authenticator`), `PulsarMonitoringStream` (Redis Streams telemetry, stubbed) |

### 1.2 High-Level Data Flow

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐     ┌──────────────────┐
│  Ingress    │────▶│  Pulsar      │────▶│  Tick       │────▶│  Worker          │
│  (HTTP/WS/  │     │  Request     │     │  Controller │     │  Dispatch        │
│   pgmq)     │     │  Handler     │     │  + Scheduler│     │  (HTTP/WS/Callback)│
└─────────────┘     └──────────────┘     └─────────────┘     └──────────────────┘
                           │                     │                     │
                           ▼                     ▼                     ▼
                    ┌──────────────┐     ┌─────────────┐     ┌──────────────────┐
                    │  Fencing /   │     │  Global Job │     │  Ack / Retry /   │
                    │  Lock (Lua)  │     │  Budget     │     │  Nack (Lua/SQL)  │
                    └──────────────┘     └─────────────┘     └──────────────────┘
                           │                     │                     │
                           ▼                     ▼                     ▼
                    ┌─────────────────────────────────────────────────────────┐
                    │              PulsarUnifiedStorage                       │
                    │  ┌─────────────────┐    ┌─────────────────────────┐    │
                    │  │   RedisDriver   │    │     PostgresDriver      │    │
                    │  │ (Locks, Budget, │    │ (pgmq, Advisory Locks,  │    │
                    │  │  Workers, Wake) │    │  Config Sync, Fencing)  │    │
                    │  └─────────────────┘    └─────────────────────────┘    │
                    └─────────────────────────────────────────────────────────┘
```

---

## 2. Module-by-Module Deep Dive & Wiring

### 2.1 Boot & Runtime Core

| File | Purpose | Key Dependencies | Called By |
|------|---------|------------------|-----------|
| `src/index.ts` | Public exports: `Pulsar`, `createQueue`, `IsolateInstance`, `PulsarRuntime`, `shutdownListener` | — | Consumers / apps |
| `src/run/index.ts` | **Application entry point** — wires drivers, storage, isolate, engine, queues, network, integrations; calls `engine.start()` + `shutdownListener` | `RedisDriver`, `PostgresDriver`, `PulsarUnifiedStorage`, `IsolateInstance`, `Pulsar`, `Nebula`, `createPulsarRequestHandler`, `shutdownListener` | `bun run src/run/index.ts` |
| `src/shared/PulsarRuntimeCore.ts` | Abstract base for all runtimes; holds `RuntimeDependencies` (queueService, clock, storage, queues, events, isolate, scheduler); implements `executeQueuesTick`, `triggerSelfInvocation`, promise tracking | `QueueService`, `PulsarClock`, `PulsarUnifiedStorage`, `EngineQueuesConfig`, `PulsarEventBus`, `IsolateInstance`, `Scheduler`, `LoggerService`, `RuntimeCacheStorage` | `PersistentRuntime`, `ServerlessRuntime`, `IsolateRuntime` |
| `src/static/config.ts` | Constants: `MIN_SERVERLESS_TIMEOUT_LIMIT_SECOND=10`, `ISOLATE_DEFAULT_SAFE_BUFFER_SEC=8`, `HEALTH_CHECK_POLICY` | — | `configValidator`, `IsolateRuntime` |
| `src/static/TimingProfile.ts` | 6 presets (`REALTIME`, `STANDARD`, `BALANCED`, `RELAXED`, `ULTRA_EFFICIENT`) + `CUSTOM`; each defines `activeTickDelayMs`, `saturatedTickDelayMs`, `idleTickDelayMs`, `maxNextTickDelayMs` | — | `Scheduler`, `ExecutionProfileSwitcher`, `ExecutionProfileSwitcherFSM` |
| `src/helpers/computeConfigDelta.ts` | Pure function: diffs old vs new `IConfigurationObject` → `{urlChanged, addedQueues, removedQueues, modifiedQueues}` | `IConfigurationObject` | `PostgresEngineOperationRepository.verifyAndSyncConfiguration` |
| `src/helpers/configValidator.ts` | Validates `EngineConfig` at bootstrap: timeout ≥ 10s, apiKey present, no duplicate queues, consumer URLs valid, socket only in PERSISTENT, network mode matches consumers, numeric bounds | `EngineConfig`, `ILogger`, `PulsarRuntime`, `EventTriggerStrategy`, `QueueModule` | `ConfigurationStore.initialize` |
| `src/helpers/gracefulShutdown.ts` | Cross-runtime signal handler (`SIGINT`/`SIGTERM` for Bun/Deno/Node); calls `engine.gracefulShutdown()` then exits | `Pulsar` | `src/run/index.ts` |
| `src/helpers/withTimeout.ts` | Generic `Promise.race` wrapper with logging; used by `TickController.shutdown` | `ILogger` | `TickController.shutdown` |
| `src/helpers/defineQueue.ts` | `createQueue(config)` merges queue + consumer into `QueueModule` | `EngineQueuesConfig`, `EngineConsumerConfig` | User queue definitions |

---

### 2.2 Runtimes & Server Layer

#### 2.2.1 Runtime Implementations

| Runtime | File | Key Characteristics |
|---------|------|---------------------|
| **PersistentRuntime** | `src/runtimes/PersistentRuntime.ts` | `shouldShutdownOnCycleComplete=false`; registers PG_NOTIFY / POLLING / WEBHOOK handlers via `RuntimeEventBridge`; validates socket worker connections before each tick |
| **ServerlessRuntime** | `src/runtimes/ServerlessRuntime.ts` | `shouldShutdownOnCycleComplete=true`; time-budget aware; uses `DeferredTickEvaluator` for future scheduling; claims wake-ups via Redis/Postgres |
| **IsolateRuntime** | `src/runtimes/IsolateRuntime.ts` | `shouldShutdownOnCycleComplete=true`; `minBootRequirementSec=5`; integrates with `IsolateInstance` for remaining-time calculations; triggers restart when isolate budget insufficient |

**Common Base** (`PulsarRuntimeCore`):  
- `executeQueuesTick` → sequential or parallel per `engine.tickConcurrency`  
- `triggerSelfInvocation` → builds headers (`x-last-execution-id`, `x-pooler`, `x-target-queue`, `x-wake-up`) → calls `queueService.triggerUrl` (pgmq `schedule_http_request`) or manual handler  
- `parseLockKey` → distinguishes `lock:idp` (interval-driven) vs `lock:edp:<queue>` (event-driven)

#### 2.2.2 Server Request Handler

| File | Responsibility |
|------|----------------|
| `src/server/PulsarRequestHandler.ts` | `handle(req)` → `QueueActionHandler` (ack/nack/retry/deregister) → `/validate_config` → `handleEngineExecution` |
| `src/server/helpers/checkFencingValidity.ts` | For `event-driven-pooler` + `executionOwner=trigger`: validates `x-fencing-token` via `ops.checkFencingTokenValidity`; rejects if missing/invalid |
| `src/server/helpers/acquireRedisLock.ts` | Acquires `lock:idp` or `lock:edp:<queue>` with `lastExecutionId` + 120s TTL; clears dispatch pending on success; returns lock key or 200 "skip" |
| `src/server/helpers/performIsolateRestart.ts` | Handles `x-restart=true`: same-isolate recycle → `engine.restartForSameIsolate`; isolate expiry → `engine.scheduleRestart`; deletes scheduled restart for target queue |

**Flow**:  
`Request` → `parseRequest` → `extractHeaders` → `checkFencingValidity` → `aquireInstanceLock` → bind isolate `current_execution_id`/`lock_key` → `performEngineRestart` → `clearWakeup` → `engine.beginLifecycle` → `triggerQueue` or `engine.start` → `awaitPendingShutdown`

---

### 2.3 Core Services & Workers

| Service | File | Role |
|---------|------|------|
| **ConfigurationStore** | `src/service/ConfigurationStore.ts` | Singleton; `initialize(baseConfig)` → deep merge defaults (swarm, engine, queue policies); `configValidator`; freezes `initialSnapshot`; `get(path)`, `set(path)`, `modifyQueue(queue, key, value)` with blocked keys; `reconcileConfiguration(repository)` → calls `verifyAndSyncConfiguration` |
| **PulsarEventBus** | `src/service/PulsarEventBus.ts` | Typed `EventTarget` wrapper; `emit<K>`, `on<K>`, `once<K>`, `drain()` (awaits all tracked handler promises) |
| **PulsarBaseService** | `src/service/PulsarBaseService.ts` | Abstract base; constructs: `storage`, `clock`, `queueService`, `scheduler`, `runtimeStrategy` (via `resolveRuntimeStrategy`), `unifiedTransportManager`, `QueueFSM` initialization (HTTP/callback queues → `READY`), `swarmManager`, `tickService`, `tickController` |
| **Pulsar (orchestrator)** | `src/service/Pulsar.service.ts` | Extends `PulsarBaseService`; `start()` → `unifiedTransportManager.bootAll()`, `reconcileConfiguration`, `configureQueueProfiles`, `runtimeStrategy.onStart`; `triggerQueue` → `runTick`; `shutdown`/`gracefulShutdown` → drains ticks, releases lock if no continuation, unsubscribes DB events, disconnects storage; `scheduleRestart`/`restartForSameIsolate` → releases lock, adds restart row, self-invokes |
| **IsolateInstance** | `src/service/Isolate.service.ts` | Tracks `isolate_id`, `start_time_ms`, `max_lifespan_sec` in `globalThis`; exposes `id`, `maxTimeSec`, `uptimeSec`, `remainingTimeSec`, `isExpired` |
| **SwarmBudgetTracker** | `src/service/SwarmBudgetTracker.ts` | Simple getters: `getMaxGlobalConcurrency()`, `getMaxGlobalJobsPerTick()` |
| **PulsarWorker** | `src/service/consumers/PulsarWorker.ts` | **Universal request parser** (`parseAnyPayload`) supporting Fetch, AWS Lambda, Node/Express, Azure, GCF; returns `ParsedRequest` with normalized headers/query/body |

---

### 2.4 Execution & Tick Engine

| Module | File | Responsibility |
|--------|------|----------------|
| **Queue.module** | `src/modules/Queue.module.ts` | `QueueService` wraps `postgres` SQL: `triggerUrl` (pgmq `schedule_http_request`), `send` (pgmq `send`), `read` (pgmq `read`), `ack`/`ackBatch` (pgmq `delete`), `retryBatch` (pgmq `set_vt`), `nackBatch` (pgmq `archive`), `getSingleQueueMetrics` (custom `pulsar.get_single_queue_metrics`), `getAllQueueMetrics` (pgmq `get_queue_metrics`) |
| **Scheduler.module** | `src/modules/Scheduler.module.ts` | `Scheduler` holds per-queue timers + `TimingProfile`; `scheduleNext` decides: **ready+slots** → `activeTickDelayMs`; **ready+full** → `saturatedTickDelayMs`; **delayed jobs** → exact `nextVisibleAt` delta (if ≤ `maxNextTickDelayMs`) else `onFutureSchedule`; **idle** → `idleTickDelayMs` |
| **Tick.module** | `src/modules/Tick.module.ts` | `TickService.run` → `getCandidatesBatch` (metrics, active workers, global/local slots, `claimGlobalJobBudget` → `queue.read` → split into batches of size `n`) → `registerWorker` (atomic Lua/SQL) → refund ungranted budget → `unifiedTransportManager.dispatchToNetwork` |
| **TickController.module** | `src/modules/TickController.module.ts` | `runTick` → `QueueFSM.canExecuteTick` → `initializeTickState` → global slot check → `tickService.run` → `updateTickCounter` (cycle limit) → `runtimeStrategy.scheduleTick`; `endTick` → stops scheduler/clock/runtime timers → emits `tick:cycle-completed`; `shutdown` → drains in-flight ticks |

---

### 2.5 Finite State Machines & Cluster

#### 2.5.1 Central Registry & Base FSM

| File | Purpose |
|------|---------|
| `src/fsm/FiniteStateMachine.ts` | Generic `StateMachine<TState>` with `allowedTransitions`, `subscribe(listener)`, `transition(newState)` (throws on invalid) |
| `src/fsm/CentralStateMachineRegistry.ts` | `Map<string, StateMachine>`; `getOrCreate(key, initial, transitions)`, `get(key)`, `remove(key)` |

#### 2.5.2 Domain FSMs

| FSM | File | States | Transitions | Used By |
|-----|------|--------|-------------|---------|
| **EngineFSM** | `src/fsm/domain/EngineFSM.ts` | `ACTIVE`, `IDLE`, `SHUTTING_DOWN`, `SHUTDOWN` | `ACTIVE→{IDLE,SHUTTING_DOWN}`, `IDLE→{ACTIVE,SHUTTING_DOWN}`, `SHUTTING_DOWN→SHUTDOWN`, `SHUTDOWN→{ACTIVE,IDLE}` | (stubbed) |
| **QueueFSM** | `src/fsm/domain/QueueFSM.ts` | `IDLE_WAITING_FOR_WORKER`, `READY`, `DRAINING` | `IDLE→READY`, `READY→{IDLE,DRAINING}`, `DRAINING→IDLE` | `TickController.runTick` (`canExecuteTick`), `NetworkEventRepository` (worker connect/disconnect), `PulsarBaseService` constructor (HTTP/callback → `READY`) |
| **ExecutionProfileFSM** | `src/fsm/domain/ExecutionProfileFSM.ts` | `ACTIVE`, `PASSIVE` | `ACTIVE↔PASSIVE` | `TickService.run` (via `ExecutionProfileSwitcherFSM.handleEmptyTick/ActiveTick`), `QueueEventRepository` |
| **StorageFSM** | `src/fsm/domain/StorageFSM.ts` | `CONNECTED`, `DISCONNECTED`, `DISCONNECTING`, `CONNECTING` | Standard connection lifecycle | (stubbed) |
| **CircuitBreakerFSM** | `src/fsm/domain/CircuitBreaker.ts` | `CLOSED`, `OPEN`, `HALF-OPEN` | `CLOSED→{HALF-OPEN,OPEN}`, `OPEN→{CLOSED,HALF-OPEN}`, `HALF-OPEN→{CLOSED,OPEN}` | `HttpNetworkDriver.broadcast` (on failure increments counter; >10 → `OPEN`) |

#### 2.5.3 Cluster Coordination (Placeholder)

| File | Purpose |
|------|---------|
| `src/cluster/Nebula.ts` | `NebulaClient.connect(instanceId, method, url)` → handshake → `wrap(callback)` returns `{start, destroy}`; `NebulaExecutionMode`: `exclusive`/`shared`/`hybrid`; `NebulaClusterConfig` with `clusterId`, `assignmentScope`, `connection`, `health`, `supportedPartitions` |

---

### 2.6 Storage & Atomic Scripts

#### 2.6.1 Drivers & Unified Storage

| File | Role |
|------|------|
| `src/storage/drivers/PostgresDriver.ts` | `postgres` client pool; `connect`/`disconnect`/`healthCheck`/`getNativeClient` |
| `src/storage/drivers/RedisDriver.ts` | Dual protocol: `ioredis` (TCP) or `@upstash/redis` (HTTP); `connect`/`disconnect`/`healthCheck`/`getNativeClient` |
| `src/storage/PulsarStorage.ts` | `PulsarUnifiedStorage` picks strategy: `AUTO` (Redis if present else PG_UNLOGGED), `REDIS_CACHE`, `PG_UNLOGGED`; instantiates `RedisQueueRepository` or `PostgresQueueRepository` + `PostgresEngineOperationRepository`; `bindInstanceId` sets driver prefixes |

#### 2.6.2 Repository Interface & Implementations

**Interface** (`src/storage/repositories/QueueRepository.ts`):  
`getActiveWorkersCount`, `getGlobalActiveWorkersCount`, `registerWorker`, `deregisterWorker`, `resetAllocatedWorkerSlots`, `claimGlobalJobBudget`, `refundGlobalJobBudget`, `acquireQueueLock`, `releaseQueueLock`, `claimWakeup`, `clearWakeup`, `evaluateDeadRun`, `clearDispatchPending`, `setFutureSchedule`, `getStopSignal`

**Postgres Implementation** (`PostgresQueueRepository.ts`):  
- Uses `pulsar.queue_cache` table (key/field/value/expires_at) + advisory locks (`pg_advisory_xact_lock`) for atomic sections  
- `registerWorker` → `pulsar.register_workers` SQL function  
- `claimGlobalJobBudget` → transaction: advisory lock on budget prefix → read clock second → upsert window key → return `{granted, window}`  
- `acquireQueueLock` / `releaseQueueLock` → upsert/delete with `expires_at` + owner check  
- `claimWakeup` → upsert with TTL; only claims if no newer/expired value exists  
- `evaluateDeadRun` → advisory lock on `dead_run:<queue>` → reads IDP/EDP locks + pending flag → returns `ALLOWED`/`IDP_LOCKED`/`EDP_LOCKED`/`EDP_DISPATCH_PENDING`/`NO_JOBS`

**Redis Implementation** (`RedisQueueRepository.ts`):  
- **All mutations via Lua scripts** (loaded at build by `lua-plugin.ts` → imported as string constants)  
- Scripts: `registerWorkers.lua`, `acquireQueueLock.lua`, `releaseQueueLock.lua`, `claimGlobalJobBudget.lua`, `refundGlobalJobBudget.lua`, `countActiveWorkers.lua`, `stop.lua`, `resetWorkers.lua`, `claimWakeUp.lua`, `clearWakeUp.lua`, `evaluateDeadRun.lua`  
- `evalScript` handles TCP vs HTTP protocol differences

#### 2.6.3 Engine Operation Repository

`PostgresEngineOperationRepository` (`src/storage/repositories/PostgresEngineOperationRepository.ts`):  
- `addRestart`/`deleteRestart`/`updateRestartOwnership` → `pulsar.pulsar_restart` table  
- `checkFencingTokenValidity` → updates `pulsar.queue_locks.last_valid_token` where `fencing_token` matches  
- `verifyAndSyncConfiguration` → upserts `pulsar.meta` with SHA256 hash; computes delta via `computeConfigDelta`; synchronizes PG triggers for EDP queues (`pulsar.handle_edp_queue_dispatch`)  
- `subscribeToDatabaseEvents` / `unsubscribe*` → `sql.listen` on channels  
- `getPollingQueueEntries` / `deletePollingQueueEntry` → `pulsar.pool_queue_entries` (FOR UPDATE SKIP LOCKED)

#### 2.6.4 Lua Script Internals (Atomic Guarantees)

| Script | Atomic Guarantee |
|--------|------------------|
| `acquireQueueLock.lua` | `GET` → if nil `SET PX`; if same owner `PEXPIRE`; else return 0 |
| `releaseQueueLock.lua` | `GET` → if owner matches `DEL` else 0 |
| `claimGlobalJobBudget.lua` | `TIME` → window key → `GET` → `INCRBY` granted → `EXPIRE 2s` if missing TTL |
| `refundGlobalJobBudget.lua` | `GET` → `SET KEEPTTL` with `max(0, current-refund)` |
| `registerWorkers.lua` | Purges expired from both queue + global hash → counts active → `min(globalAvail, localAvail)` → `HSET` granted workers in both hashes with same `expireAt` |
| `countActiveWorkers.lua` | `HGETALL` → count fields with `expireAt > now` |
| `resetWorkers.lua` | `HKEYS` queue hash → chunked `HDEL` global hash → `DEL` queue hash |
| `evaluateDeadRun.lua` | IDP: check owner; EDP: check lock + pending flag → `SET PX dispatchTtlMs` on pending |
| `claimWakeUp.lua` | `GET` current → if exists and `now < cur ≤ target` return 0 else `SET PX ttl` |
| `clearWakeUp.lua` | (empty — handled by `DEL` in repo) |
| `stop.lua` | `GET` → return 1 if `true`/`1` else 0 |

#### 2.6.5 SQL Scripts

| Script | Purpose |
|--------|---------|
| `registerWorker.sql` | (Empty — logic in `pulsar.register_workers` function) |

#### 2.6.6 Lua Plugin

`lua-plugin.ts` — Bun plugin: `onLoad` for `*.lua` → `export default "<escaped lua source>"`; enables `import SCRIPT from "./scripts/lua/xxx.lua"`

---

### 2.7 Subsystems, Events, Network & Monitoring

| Subsystem | File | Purpose |
|-----------|------|---------|
| **PulsarClock** | `src/subsys/PulsarClock.ts` | `maxExecutionBudgetSec` + `safetyBufferMs`; `trackExecutionTime` records durations; `getTimeRemaining`; `isSafeToContinue` (avg tick estimate); `registerRemainingTimeWatchdog` (1s interval) |
| **DeferredTickEvaluator** | `src/subsys/DeferredTickEvaluator.ts` | `evaluateUpcomingDelayedNext` → checks remaining budget vs required; `startWatchdog` (1s interval) → emits `tick:time-exceeded` + `tick:cycle-completed`; `forceExecuteTickLater` (chained `setTimeout` for >24d delays) |
| **ExecutionProfileSwitcher** | `src/subsys/ExecutionProfileSwitcher.ts` | `transitionToIdleMode` / `transitionToActiveMode` → `config.modifyQueue(queue, 'profile', idleProfile)` |
| **RuntimeCacheStorage** | `src/subsys/RuntimeCacheStorage.ts` | In-memory `Map` with `kv` (set/get/has/delete/clear), `references` (alias), `lists` (Set per key: add/remove/get/has) |
| **RuntimeEventBridge** | `src/subsys/RuntimeEventBridge.ts` | `registerPgNotifyHandler` → `sql.listen('channel_pulsar_event_driven_queue')` → `handleTriggerValidity` (fencing token + EDP lock + QueueFSM READY) → `ctx.runTick`; `registerPollingHandler` → interval poll `pool_queue_entries`; `httpEventDrivenQueueTrigger` (webhook path) |
| **EventSubscriptionModule** | `src/subsys/events/EventSubscriptionModule.module.ts` | Wires `PulsarEventBus` events to repositories: `TickEventRepository` (cycle-completed, force-run, end, time-exceeded, health-check), `QueueEventRepository` (profile transitions), `NetworkEventRepository` (worker connect/register/disconnect/all-disconnected) |
| **TickEventRepository** | `src/subsys/events/repositories/TickEventRepository.ts` | `onCycleCompleted` → if `shouldShutdownOnCycleComplete` → `shutdown()` else reset tick state, cleanup EDP lock, re-run tick; `onForceRun` → `runtimeContext.runTick`; `onTimeExceeded`/`onTickEnd` → `tickController.endTick` |
| **QueueEventRepository** | `src/subsys/events/repositories/QueueEventRepository.ts` | Mirrors `ExecutionProfileSwitcher` logic: modifies queue profile via `config.modifyQueue` |
| **NetworkEventRepository** | `src/subsys/events/repositories/NetworkEventRepository.ts` | `onWorkerRegistered` → `QueueFSM.handleWorkerConnected` → if was `IDLE_WAITING_FOR_WORKER` → `resetAllocatedWorkerSlots` → catch-up tick (buffered events or metrics >0); `onWorkerDisconnected`/`onWorkerAllDisconnected` → `QueueFSM.handleWorkerDisconnected` |
| **UnifiedTransportManager** | `src/network/UnifiedTransportManager.ts` | `bootAll` → starts `NetworkInterface` + drivers; `dispatchToNetwork` → matches consumer type (`http`/`socket`/`callback`) to driver; HTTP → `HttpNetworkDriver.broadcast` (msgpack/JSON + headers); WS → `WebSocketNetworkDriver.broadcast` (round-robin cursor) |
| **HttpNetworkDriver** | `src/network/drivers/HttpNetworkDriver.ts` | `broadcast` → `fetch(consumer.url/dispatch)` with `x-worker-id`, `x-batch-size`, `x-pulsar-callback-url`, `x-api-key`; on error → `CircuitBreakerFSM.handleFailedDispatch` |
| **WebSocketNetworkDriver** | `src/network/drivers/WebSocketNetworkDriver.ts` | `onConnectionOpen` → emits `network-socket:worker-connected`; `onMessage` → `REGISTER` (validates apiKey, `peer.subscribe(queue)`, `memory.lists.add`, emits `worker-queue-register`) or trigger → `triggerHandler`; `onConnectionClose` → `memory.lists.remove`, emits disconnect events |
| **Authenticator** | `src/network/auth/Authenticator.ts` | (Empty — placeholder) |
| **PulsarMonitoringStream** | `src/monitoring/PulsarMonitoringStreamProducer.ts` | (Stubbed — Redis Streams `XADD` to `orders_stream`) |

---

## 3. End-to-End Execution Flows

### 3.1 Startup & Boot

```
src/run/index.ts
  │
  ├─▶ new RedisDriver({protocol, connectionString}) → connect()
  ├─▶ new PostgresDriver({connectionString}) → connect()
  ├─▶ new PulsarUnifiedStorage({cache, db, strategy:"AUTO"}) → connect() → bindInstanceId()
  ├─▶ new IsolateInstance(40)
  ├─▶ getEngine(instanceId) → new Pulsar({
  │       runtime: PERSISTENT,
  │       storage: unifiedStorage,
  │       queues: [Queue1],
  │       swarmConfig: {maxGlobalConcurrency:1000, globalMaxJobsPerTick:100000},
  │       engine: {poolingIntervalMS:500, healthCheckIntervalSec:15, cycleTickLimit:1000, tickConcurrency:"sequential", interventionPolicy:"disabled"},
  │       eventTriggerStrategy: POSTGRES_NOTIFY,
  │       networkInterface: {mode:"hybrid", port:4501},
  │       integrations: [PulsarEventsIntegrations],
  │       onEvents: {queueComplete}
  │     })
  │       │
  │       └─▶ PulsarBaseService.constructor(baseConfig)
  │             ├─▶ config.initialize(baseConfig) → configValidator()
  │             ├─▶ storage.connect() → bindInstanceId()
  │             ├─▶ new PulsarClock({maxExecutionBudgetSec, safetyBufferMs:8000})
  │             ├─▶ new QueueService(storage)
  │             ├─▶ new Scheduler()
  │             ├─▶ resolveRuntimeStrategy() → new PersistentRuntime(deps)
  │             ├─▶ new UnifiedTransportManager(networkConfig, storage, queueService)
  │             ├─▶ QueueFSM initialization:
  │             │       PERSISTENT + HTTP/callback consumer → machine.transition('READY')
  │             ├─▶ new SwarmManager(...)
  │             ├─▶ new TickService({queue, storage, swarmManager, unifiedTransportManager})
  │             └─▶ new TickController({scheduler, storage, tickService, clock, runtimeStrategy})
  │
  ├─▶ engine.start()
  │       ├─▶ unifiedTransportManager.bootAll() → NetworkInterface.start() + drivers.start()
  │       ├─▶ config.reconcileConfiguration(storage.ops) → verifyAndSyncConfiguration()
  │       ├─▶ tickController.initializeState()
  │       ├─▶ configureQueueProfiles() → scheduler.registerQueueProfile()
  │       └─▶ runtimeStrategy.onStart(executionContext) → executeQueuesTick(runTick)
  │
  └─▶ shutdownListener(engine) → SIGINT/SIGTERM → engine.gracefulShutdown()
```

### 3.2 Job Enqueue → Tick → Worker Execution

```
1. Producer calls QueueService.send(queue, message, delaySeconds)
   └─▶ pgmq.send(queue, messageJson, delay) → returns msg_id

2. TickController.runTick(queueConfig)  (triggered by scheduler or event)
   ├─▶ QueueFSM.canExecuteTick(queue) → must be READY
   ├─▶ tickController.initializeTickState(queueConfig)
   ├─▶ globalAvailableSlots = maxGlobalConcurrency - globalActiveWorkers
   ├─▶ if slots > 0 → tickService.run(queueConfig, globalAvailableSlots)
   │       ├─▶ getCandidatesBatch:
   │       │       ├─▶ storage.repository.getActiveWorkersCount(queue)
   │       │       ├─▶ localAvailable = concurrency - activeWorkers
   │       │       ├─▶ effectiveSlots = min(localAvailable, maxGlobalSlotsAllowed)
   │       │       ├─▶ desiredToFetch = min(effectiveSlots * n, maxJobsPerTick)
   │       │       ├─▶ claimGlobalJobBudget(desiredToFetch, globalMaxJobsPerTick)
   │       │       │       └─▶ Redis: claimGlobalJobBudget.lua (atomic window + INCRBY)
   │       │       │       └─▶ Postgres: advisory lock + queue_cache upsert
   │       │       ├─▶ queue.read(queue, sleep, maxToFetch) → pgmq.read()
   │       │       ├─▶ if jobs < granted → refundGlobalJobBudget(unused)
   │       │       └─▶ split jobs into batches of size n → candidateBatches[]
   │       ├─▶ registerWorker(queue, candidateBatches, concurrency, maxGlobalConcurrency)
   │       │       └─▶ Redis: registerWorkers.lua (purge expired, count, grant atomically)
   │       │       └─▶ Postgres: pulsar.register_workers SQL function
   │       ├─▶ refundGlobalJobBudget for ungranted batches
   │       └─▶ unifiedTransportManager.dispatchToNetwork(queue, {batch, worker_id})
   │             ├─▶ HTTP: HttpNetworkDriver.broadcast → fetch(consumer.url/dispatch, msgpack)
   │             ├─▶ WS: WebSocketNetworkDriver.broadcast → peer.send(msgpack)
   │             └─▶ CALLBACK: targetQueue.consumer.handler({payload, queue, attempts, workerId, autoFree})
   │
3. Worker processes batch → POST /ack (or /nack, /retry, /deregister)
   └─▶ QueueActionHandler.tryHandle → QueueService.ackBatch/nackBatch/retryBatch/deregisterWorker
       ├─▶ ackBatch → pgmq.delete(queue, msg_ids[])
       ├─▶ nackBatch → pgmq.archive(queue, msg_ids[])
       ├─▶ retryBatch → pgmq.set_vt(queue, msg_ids[], 0)
       └─▶ deregisterWorker → storage.repository.deregisterWorker(workerId, queue)
           └─▶ Redis: HDEL queue_hash + global_hash
           └─▶ Postgres: DELETE FROM queue_cache WHERE key=... OR key=global AND field LIKE...
```

### 3.3 Profile Switching, Failover & Shutdown

**Execution Profile Switching** (idle ↔ active):  
`TickService.run` → `ExecutionProfileSwitcherFSM.handleEmptyTick/ActiveTick`  
→ `handleEmptyTick`: increments `consecutiveEmptyTicks[queue]`; if ≥ `idleThresholdTicks` (default 10) + `stateTransitionPolicy.enabled` → `machine.transition('PASSIVE')` → emits `queue:transition-profile-to-passive` → `QueueEventRepository.handleTransitionToIdleProfile` → `config.modifyQueue(queue, 'profile', idleTimingProfile)`  
→ `handleActiveTick`: resets counter; if was `PASSIVE` → `machine.transition('ACTIVE')` → emits `queue:transition-profile-to-active` → restores original profile

**Fencing Tokens (Split-Brain Prevention)**:  
- Event-driven pooler: DB trigger inserts into `pulsar.pool_queue_entries` with `fencing_token` (monotonic)  
- `RuntimeEventBridge.handleTriggerValidity` → `ops.checkFencingTokenValidity(queue, token)` → `UPDATE queue_locks SET last_valid_token=token WHERE fencing_token=token AND last_valid_token≤token`  
- Only engine instance holding matching `fencing_token` proceeds; stale invocations rejected

**Graceful Shutdown** (`gracefulShutdown.ts` + `Pulsar.gracefulShutdown`):  
1. `shuttingDown = true`  
2. `tickController.shutdown()` → `endTick` all queues → cancels schedulers/clocks/runtime timers → awaits in-flight ticks (10s timeout)  
3. `clock.stopRemainingTimeWatchdog()`  
4. `runtimeStrategy.purgeTimersAndAwaitPromises()`  
5. If no continuation scheduled → `releaseExecutionLock(lockKey, currentExecutionId)`  
6. `storage.ops.unsubscribeAllDatabaseEvents()` → `pingHealthCheck()` → `storage.disconnect()`  
7. `PulsarEventBus.drain()` → `terminateProcess(0)`

---

## 4. Visual Diagrams

### 4.1 Architecture Diagram (Mermaid)

```mermaid
graph TB
    %% External producers/consumers
    Producer[("Producer\n(pgmq.send / HTTP)")]
    Worker[("Worker\n(HTTP / WS / Callback)")]

    %% Entry points
    subgraph Ingress["Ingress Layer"]
        direction TB
        HTTPServer[("Bun.serve / crossws\n:4501")]
        PGNotify[("Postgres LISTEN/NOTIFY")]
        Polling[("Polling Loop\npool_queue_entries")]
        Webhook[("pg_net Webhook")]
    end

    %% Request handling
    subgraph RequestHandler["Request Handler"]
        direction TB
        ParseReq["parseRequest / extractHeaders"]
        FenceCheck["checkFencingTokenValidity"]
        LockAcquire["aquireInstanceLock\n(lock:idp / lock:edp:queue)"]
        RestartLogic["performEngineRestart"]
    end

    %% Core engine
    subgraph CoreEngine["Pulsar Core Engine"]
        direction TB
        ConfigStore["ConfigurationStore\n(singleton, live config)"]
        EventBus["PulsarEventBus\n(typed EventTarget)"]
        Clock["PulsarClock\n(budget + watchdog)"]
        Scheduler["Scheduler\n(TimingProfile timers)"]
        TickCtrl["TickController\n(cycle limits, health)"]
        TickSvc["TickService\n(batch + dispatch)"]
        QueueSvc["QueueService\n(pgmq SQL)"]
        Swarm["SwarmBudgetTracker\n(global limits)"]
        RuntimeCore["PulsarRuntimeCore\n(abstract base)"]
    end

    %% Runtime strategies
    subgraph Runtimes["Runtime Strategies"]
        direction LR
        PersistentRT["PersistentRuntime\n(PG_NOTIFY/POLLING/WEBHOOK)"]
        ServerlessRT["ServerlessRuntime\n(time-budget aware)"]
        IsolateRT["IsolateRuntime\n(V8 isolate lifecycle)"]
    end

    %% State machines
    subgraph FSMs["Finite State Machines"]
        direction LR
        QueueFSM["QueueFSM\nIDLE→READY→DRAINING"]
        ProfileFSM["ExecutionProfileFSM\nACTIVE↔PASSIVE"]
        CircuitFSM["CircuitBreakerFSM\nCLOSED→OPEN→HALF-OPEN"]
        EngineFSM["EngineFSM"]
        StorageFSM["StorageFSM"]
    end

    %% Storage abstraction
    subgraph Storage["Unified Storage"]
        direction TB
        UnifiedStorage["PulsarUnifiedStorage\n(strategy: AUTO/REDIS_CACHE/PG_UNLOGGED)"]
        RedisDrv["RedisDriver\n(ioredis / @upstash)"]
        PGDrv["PostgresDriver\n(postgres.js)"]
        RedisRepo["RedisQueueRepository\n(Lua scripts)"]
        PGRepo["PostgresQueueRepository\n(advisory locks + SQL)"]
        EngOps["PostgresEngineOperationRepository\n(config sync, fencing, restarts)"]
    end

    %% Network transport
    subgraph Transport["Network Transport"]
        direction TB
        UnifiedTM["UnifiedTransportManager"]
        HTTPDrv["HttpNetworkDriver\n(msgpack + fetch)"]
        WSDrv["WebSocketNetworkDriver\n(round-robin cursor)"]
        NetIf["NetworkInterface\n(crossws server)"]
    end

    %% Subsystems
    subgraph Subsystems["Subsystems"]
        direction TB
        EventBridge["RuntimeEventBridge\n(PG_NOTIFY/POLLING/WEBHOOK)"]
        DeferredEval["DeferredTickEvaluator\n(future scheduling)"]
        ProfileSwitcher["ExecutionProfileSwitcher"]
        CacheStorage["RuntimeCacheStorage\n(KV + Lists)"]
        EventSub["EventSubscriptionModule\n(wires events → repos)"]
    end

    %% Connections
    Producer --> HTTPServer
    Producer --> PGNotify
    Producer --> Polling
    Producer --> Webhook

    HTTPServer --> ParseReq
    PGNotify --> EventBridge
    Polling --> EventBridge
    Webhook --> EventBridge

    ParseReq --> FenceCheck --> LockAcquire --> RestartLogic
    RestartLogic --> CoreEngine

    ConfigStore -.-> CoreEngine
    EventBus -.-> CoreEngine
    Clock -.-> CoreEngine
    Scheduler -.-> TickCtrl
    TickCtrl --> TickSvc
    TickSvc --> QueueSvc
    TickSvc --> Swarm
    TickSvc --> UnifiedTM
    RuntimeCore --> PersistentRT
    RuntimeCore --> ServerlessRT
    RuntimeCore --> IsolateRT

    TickCtrl -.-> QueueFSM
    TickSvc -.-> ProfileFSM
    HTTPDrv -.-> CircuitFSM
    PersistentRT -.-> EngineFSM
    UnifiedStorage -.-> StorageFSM

    UnifiedStorage --> RedisDrv
    UnifiedStorage --> PGDrv
    RedisDrv --> RedisRepo
    PGDrv --> PGRepo
    PGDrv --> EngOps

    UnifiedTM --> HTTPDrv
    UnifiedTM --> WSDrv
    UnifiedTM --> NetIf

    EventBridge --> EventSub
    DeferredEval --> Scheduler
    ProfileSwitcher --> ConfigStore
    CacheStorage -.-> CoreEngine
    EventSub --> TickCtrl
    EventSub -.-> QueueFSM
    EventSub -.-> ProfileFSM
    EventSub -.-> UnifiedTM

    TickSvc --> Worker
    UnifiedTM --> Worker
```

### 4.2 Job Lifecycle Sequence Diagram (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    actor Producer
    participant PG as Postgres (pgmq)
    participant Redis as Redis
    participant Engine as Pulsar Engine
    participant Scheduler as Scheduler
    participant TickCtrl as TickController
    participant TickSvc as TickService
    participant QueueSvc as QueueService
    participant Repo as QueueRepository
    participant Transport as UnifiedTransportManager
    participant Worker as Worker Consumer

    %% Enqueue
    Producer->>PG: pgmq.send(queue, message, delay)
    PG-->>Producer: msg_id

    %% Tick scheduling (interval-driven)
    Scheduler->>TickCtrl: scheduleNext(metrics, onNext)
    Note right of Scheduler: activeTickDelayMs / saturatedTickDelayMs / exact delta

    %% Tick execution
    TickCtrl->>TickCtrl: runTick(queueConfig)
    TickCtrl->>QueueFSM: canExecuteTick(queue) → READY?
    alt Queue not READY
        TickCtrl-->>Scheduler: endTick (blocked)
    else Queue READY
        TickCtrl->>Repo: getGlobalActiveWorkersCount()
        Repo-->>TickCtrl: count
        TickCtrl->>TickSvc: run(queueConfig, globalSlots)
        TickSvc->>Repo: getActiveWorkersCount(queue)
        Repo-->>TickSvc: activeWorkers
        TickSvc->>Repo: claimGlobalJobBudget(desired, globalMax)
        Note over Repo: Lua: claimGlobalJobBudget.lua<br/>or SQL: advisory lock + upsert
        Repo-->>TickSvc: {granted, window}
        TickSvc->>QueueSvc: read(queue, vt, granted)
        QueueSvc->>PG: pgmq.read(queue, vt, granted)
        PG-->>QueueSvc: jobs[]
        alt jobs < granted
            TickSvc->>Repo: refundGlobalJobBudget(unused, window)
        end
        TickSvc->>Repo: registerWorker(queue, batches, concurrency, globalMax)
        Note over Repo: Lua: registerWorkers.lua<br/>or SQL: pulsar.register_workers
        Repo-->>TickSvc: grantedWorkerIds[]
        TickSvc->>Transport: dispatchToNetwork(queue, {batch, worker_id})
        Transport->>Worker: POST /dispatch (HTTP) or WS send (msgpack)
        Worker->>Transport: POST /ack (or /nack, /retry)
        Transport->>QueueSvc: ackBatch/nackBatch/retryBatch
        QueueSvc->>PG: pgmq.delete / archive / set_vt
    end

    %% Event-driven trigger (PG_NOTIFY)
    PG-->>EventBridge: NOTIFY channel_pulsar_event_driven_queue
    EventBridge->>Repo: checkFencingTokenValidity(queue, token)
    Repo->>PG: UPDATE queue_locks SET last_valid_token=token WHERE fencing_token=token
    PG-->>Repo: is_valid
    alt Valid token
        EventBridge->>Repo: acquireQueueLock(lock:edp:queue, executionId, 120s)
        Repo-->>EventBridge: acquired
        EventBridge->>TickCtrl: runTick(queueConfig)
    else Invalid token
        EventBridge-->>Engine: reject (200 skip)
    end

    %% Future scheduling (delayed jobs)
    Scheduler->>DeferredEval: onFutureSchedule(nextVisibleAt)
    DeferredEval->>Repo: claimWakeup(queue, targetMs, ttl)
    Repo-->>DeferredEval: claimed
    DeferredEval->>RuntimeCore: triggerSelfInvocation({delaySec, isWakeUp:true})
    RuntimeCore->>QueueSvc: triggerUrl(selfURL, headers, delaySec)
    QueueSvc->>PG: pulsar.schedule_http_request(url, delay, POST, body, headers)

    %% Profile switching
    TickSvc->>ProfileFSM: handleEmptyTick / handleActiveTick
    ProfileFSM->>EventBus: emit queue:transition-profile-to-passive/active
    EventBus->>QueueEventRepo: handleTransitionToIdle/ActiveProfile
    QueueEventRepo->>ConfigStore: modifyQueue(queue, 'profile', newProfile)

    %% Graceful shutdown
    Signal->>Engine: SIGTERM
    Engine->>TickCtrl: shutdown()
    TickCtrl->>TickCtrl: endTick all queues
    TickCtrl->>Scheduler: cancel all
    TickCtrl->>Clock: stopWatchdog
    Engine->>RuntimeCore: purgeTimersAndAwaitPromises
    alt No continuation scheduled
        Engine->>Repo: releaseQueueLock(lockKey, executionId)
    end
    Engine->>EngOps: unsubscribeAllDatabaseEvents
    Engine->>Storage: disconnect()
    Engine->>EventBus: drain()
    Engine->>Process: exit(0)
```

---

## 5. Key Design Invariants & Guarantees

| Invariant | Enforcement Mechanism |
|-----------|----------------------|
| **Single active tick per queue per lock** | `acquireQueueLock` (Lua/SQL) + `evaluateDeadRun` (advisory lock / Lua) |
| **Global job budget never exceeded** | `claimGlobalJobBudget` atomic window + `refundGlobalJobBudget` on shortfall |
| **Worker slots tracked globally + locally** | `registerWorkers.lua` / `pulsar.register_workers` purges expired, counts both registries, grants `min(globalAvail, localAvail)` |
| **Fencing token monotonicity** | `checkFencingTokenValidity` updates `last_valid_token` only if `fencing_token` matches and `last_valid_token ≤ token` |
| **No duplicate queue names** | `configValidator` throws on duplicate `queue` in config |
| **Socket consumers only in PERSISTENT** | `configValidator` rejects socket in `SERVERLESS_VM`/`V8_ISOLATE` |
| **Network mode matches consumers** | `configValidator` ensures `websocket` mode has no HTTP consumers, `http` mode has no socket consumers |
| **Tick cycle limit respected** | `TickController.updateTickCounter` → `endTick` when `count ≥ cycleTickLimit` |
| **Isolate budget respected** | `IsolateRuntime` / `ServerlessRuntime` check `clock.isSafeToContinue()` + `DeferredTickEvaluator` watchdog |
| **Event bus handlers awaited on shutdown** | `PulsarEventBus.drain()` in `awaitPendingShutdown` |

---

## 6. Extension Points

| Extension Point | How to Use |
|-----------------|------------|
| **Custom TimingProfile** | Pass `profile: {activeTickDelayMs, saturatedTickDelayMs, idleTickDelayMs, maxNextTickDelayMs}` in queue config |
| **Custom Consumer** | Use `type: "callback"` with `handler(jobContext)`; call `autoFree()` to release slot |
| **Integration Module** | Implement `IIntegration {module: string; main(engine): Promise<void>}`; add to `integrations[]` |
| **Custom Logger** | Implement `ILogger`; register via `PulsarLoggerIntegrations` or `engine.logger.setProvider(custom)` |
| **Nebula Cluster** | (Future) Set `nebula: {enabled:true, clusterId, assignmentScope, connection, health}` in config |
| **Event Trigger Strategy** | Choose `POSTGRES_NOTIFY` (needs direct TCP), `WEBHOOK` (needs `pg_net` + public URL), `POLLING` (works everywhere) |

---

## 7. File Map Quick Reference

```
packages/core/
├── src/
│   ├── index.ts                          # Public exports
│   ├── run/index.ts                      # App entry point
│   ├── shared/PulsarRuntimeCore.ts       # Runtime abstract base
│   ├── static/
│   │   ├── config.ts                     # Constants
│   │   ├── TimingProfile.ts              # 6 timing presets
│   │   └── static.ts                     # WORKER_TTL_MS
│   ├── helpers/
│   │   ├── computeConfigDelta.ts
│   │   ├── configValidator.ts
│   │   ├── gracefulShutdown.ts
│   │   ├── withTimeout.ts
│   │   ├── defineQueue.ts
│   │   └── generateShaHash.ts
│   ├── service/
│   │   ├── Pulsar.service.ts             # Main orchestrator
│   │   ├── PulsarBaseService.ts          # Base constructor + wiring
│   │   ├── Isolate.service.ts            # V8 isolate tracker
│   │   ├── PulsarEventBus.ts             # Typed event bus
│   │   ├── SwarmBudgetTracker.ts         # Global limits
│   │   ├── ConfigurationStore.ts         # Live config + validation
│   │   └── consumers/PulsarWorker.ts     # Universal request parser
│   ├── runtimes/
│   │   ├── runtimeTypes.ts               # IRuntimeExecutionContext, IPulsarRuntime
│   │   ├── PersistentRuntime.ts
│   │   ├── ServerlessRuntime.ts
│   │   └── IsolateRuntime.ts
│   ├── modules/
│   │   ├── Queue.module.ts               # pgmq operations
│   │   ├── Scheduler.module.ts           # Profile-driven scheduling
│   │   ├── Tick.module.ts                # Batch + dispatch
│   │   └── TickController.module.ts      # Tick lifecycle
│   ├── fsm/
│   │   ├── FiniteStateMachine.ts         # Generic FSM
│   │   ├── CentralStateMachineRegistry.ts
│   │   └── domain/
│   │       ├── EngineFSM.ts
│   │       ├── QueueFSM.ts
│   │       ├── ExecutionProfileFSM.ts
│   │       ├── StorageFSM.ts
│   │       └── CircuitBreaker.ts
│   ├── cluster/Nebula.ts                 # Placeholder cluster client
│   ├── storage/
│   │   ├── PulsarStorage.ts              # Unified storage orchestrator
│   │   ├── index.ts
│   │   ├── drivers/
│   │   │   ├── types.ts
│   │   │   ├── RedisDriver.ts
│   │   │   └── PostgresDriver.ts
│   │   └── repositories/
│   │       ├── QueueRepository.ts        # Interface
│   │       ├── RedisQueueRepository.ts   # Lua scripts
│   │       ├── PostgresQueueRepository.ts# Advisory locks + SQL
│   │       └── PostgresEngineOperationRepository.ts
│   ├── scripts/
│   │   ├── lua/*.lua                     # 11 atomic Lua scripts
│   │   └── sql/registerWorker.sql        # (Empty — handled by PG function)
│   ├── subsys/
│   │   ├── PulsarClock.ts
│   │   ├── DeferredTickEvaluator.ts
│   │   ├── ExecutionProfileSwitcher.ts
│   │   ├── RuntimeCacheStorage.ts
│   │   ├── RuntimeEventBridge.ts
│   │   ├── LoggerService.ts
│   │   └── events/
│   │       ├── EventSubscriptionModule.module.ts
│   │       ├── context/EngineContext.ts
│   │       └── repositories/
│   │           ├── TickEventRepository.ts
│   │           ├── QueueEventRepository.ts
│   │           └── NetworkEventRepository.ts
│   ├── network/
│   │   ├── UnifiedTransportManager.ts
│   │   ├── NetworkInterface.ts
│   │   ├── abstract/BaseNetworkDriver.ts
│   │   ├── drivers/
│   │   │   ├── HttpNetworkDriver.ts
│   │   │   └── WebSocketNetworkDriver.ts
│   │   ├── auth/Authenticator.ts
│   │   ├── helpers/
│   │   │   ├── QueueActionHandler.ts
│   │   │   ├── httpQueueOperations.ts
│   │   │   └── httpFetchHandler.ts
│   │   └── interfaces/network.types.ts
│   ├── monitoring/
│   │   ├── PulsarMonitoringStream.ts
│   │   ├── PulsarMonitoringStreamProducer.ts
│   │   └── index.ts
│   ├── integrations/
│   │   ├── PulsarEventsIntegrations.ts
│   │   ├── PulsarLoggerIntegrations.ts
│   │   └── index.ts
│   ├── server/
│   │   ├── index.ts
│   │   ├── PulsarRequestHandler.ts
│   │   ├── parser/parseRequest.ts
│   │   ├── utility/extract-headers.tsx
│   │   └── helpers/
│   │       ├── acquireRedisLock.ts
│   │       ├── checkFencingValidity.ts
│   │       └── performIsolateRestart.ts
│   └── types/
│       ├── base.types.ts
│       ├── config.types.ts
│       ├── consumer.types.ts
│       ├── engine.types.ts
│       ├── events.type.ts
│       ├── integrations.types.ts
│       ├── nebula.types.ts
│       ├── queue.types.ts
│       └── runtime.types.ts
├── build.ts                              # Bun build script
├── lua-plugin.ts                         # Lua → JS module plugin
├── policy.yaml                           # LinkScribe-specific flags
├── Dockerfile                            # Multi-stage Bun image
└── tsconfig.json
```

---

## 8. Build & Deployment

| Artifact | Command |
|----------|---------|
| **TypeScript compilation** | `bun run build` → `build.ts` (Bun.build + `tsc -p tsconfig.json`) |
| **Lua loading** | `lua-plugin.ts` transforms `import X from "./scripts/lua/x.lua"` → `export default "<lua source>"` |
| **Docker** | Multi-stage: `oven/bun:1` → install deps → test → build → release image with `dist/`, `node_modules`, `package.json` |
| **Entrypoint** | `bun run dist/index.js` (adjust if entrypoint differs) |

---

*Generated by automated codebase analysis. All explanations trace directly to source files in `packages/core/src/`.*