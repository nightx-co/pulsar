import { PulsarRuntimeCore, type RuntimeDependencies } from "../shared/PulsarRuntimeCore.ts";
import { config } from "../service/ConfigurationStore.ts";
import { DeferredTickEvaluator } from "../subsys/DeferredTickEvaluator.ts";
import { PulsarEventBus } from "../service/PulsarEventBus.ts";
import { PulsarRuntime } from "../types/runtime.types.ts";

import type { EngineQueuesConfig } from "../types/queue.types.ts";
import type { IRuntimeExecutionContext } from "./runtimeTypes.ts";

export class IsolateRuntime extends PulsarRuntimeCore {
    public readonly type = "V8_ISOLATE";
    public readonly shouldShutdownOnCycleComplete = true;
    public override minBootRequirementSec = 5;

    private deferredTickEvaluator : DeferredTickEvaluator;

    constructor(private deps : RuntimeDependencies) {
        super(deps);

        this.deferredTickEvaluator = new DeferredTickEvaluator(
            this.minBootRequirementSec,
            this.scheduler,
            this.clock,
            this.logger
        )
    }

    public override onBoot(ctx : IRuntimeExecutionContext) {
        this.logger.log(`[EngineRuntime] : Initialized V8 Isolate Runtime.`);
        this.memory.references.set('runtime_context', ctx);
    }

    public override async onStart(ctx : IRuntimeExecutionContext) {
        await this.executeQueuesTick(ctx.runTick);
    }

    public override async executeTick(queueConfig : EngineQueuesConfig, tickRunner : () => Promise<void>) {
        const { queue } = queueConfig;

        this.deferredTickEvaluator.stopRuntimeWatchdog();

        const isSafeToContinue = this.deps.clock.isSafeToContinue();

        if (!isSafeToContinue) {
            PulsarEventBus.emit("tick:time-exceeded", {
                queue,
                elapsedMs : this.deps.clock.getElapsedTotalTime()
            })
            
            return;
        }

        // unfinished, status : pending
        if(queueConfig.interventionPolicy == "tick" || (queueConfig.interventionPolicy == "inherit" && config.get('engine.interventionPolicy') == "tick")) {
            const shouldStop = await this.storage.repository.getStopSignal(queueConfig.queue);
            
            if(shouldStop) {
                PulsarEventBus.emit("tick:cycle-completed", { queue, cycles : 1 });
                return;
            }
        }

        await this.deps.clock.trackExecutionTime({ contextId: queue }, tickRunner);
    }

    public override async scheduleTick(queueConfig : EngineQueuesConfig, tickRunner : () => Promise<void>) {
        const { queue, concurrency, pooler } = queueConfig;

        const ctx = this.runtimeContext;
        const metrics = await this.queueService.getSingleQueueMetrics(queue);

        if (!metrics || !metrics.queueName) {
            this.logger.error(`[Pulsar] : Failed to fetch metrics for ${queue}. Halting queue.`);
            this.logger.error(JSON.stringify(metrics));
            PulsarEventBus.emit("tick:cycle-completed", { queue, cycles: 1 });
            return;
        }

        if(metrics?.total == 0) {
            if(pooler == "event-driven-pooler") {
                this.logger.log(`[Tick] : [${queue}] - Tick Process Ended. Cycle Limit Reached`);
                PulsarEventBus.emit("tick:cycle-completed", { queue, cycles: 1 });
                return;
            }
        }

        const activeWorkers = await this.storage.repository.getActiveWorkersCount(queue);
        const availableSlots = Math.max(0, concurrency - activeWorkers);
        
        const wrappedTickRunner = async () => {
            this.deferredTickEvaluator.stopRuntimeWatchdog();
            await tickRunner();
        }

        this.scheduler.scheduleNext({
            metrics : { queue, availableSlots, ...metrics },
            onNext : wrappedTickRunner,
            onUpcomingDelayedNext: (upcomingTimeMs : number) => {
                this.logger.log(`[Scheduler] : Next tick scheduled in ${(upcomingTimeMs / 1000).toFixed(2)}s`);
                return this.deferredTickEvaluator.evaluateUpcomingDelayedNext(upcomingTimeMs, queue)
            },
            onFutureSchedule : (nextVisibleAt) => {
                this.trackPromiseCallback(async () => {
                    /*
                        `inTheFutureSeconds` DOES NOT CALCULATE REMAINING ISOLATE TIME FOR THE FUTURE CALL. THIS COULD INTRODUCE AN EDGE CASE WHERE THE
                        CURRENT ISOLATE HAS 40 SECONDS REMAINING AND `inTheFutureSeconds` IS 39 SECONDS. WHEN THE FUTURE REQUEST ARRIVES, IF IT HAPPENS
                        TO LAND ON THE SAME ISOLATE, IT MAY FAIL AND THE ENGINE COULD STALL UNTIL THE NEXT RESTART OR EVENT. WHILE THE LIKELIHOOD IN A
                        PRODUCTION EDGE ENVIRONMENT IS QUITE LOW, EDGE CASES LIKE THIS WILL BE TREATED WITH GREATER PRIORITY IN THE FUTURE.
                    */

                    const targetMs = nextVisibleAt + 1000;
                    const waitMs = Math.max(0, targetMs - Date.now());
                    const inTheFutureSeconds = Math.ceil(waitMs / 1000);
                
                    const claimed = await this.storage.repository.claimWakeup(queue, targetMs, waitMs + 10000);
                    
                    this.logger.log(`[Scheduler] : claimWakeup(${queue}) target=${targetMs} claimed=${claimed}`);
                
                    if (!claimed) {
                        this.logger.log(`[Scheduler] : Wakeup already pending for ${queue} at or before target. Skipping.`);
                    }

                    else {
                        this.logger.log(`[Scheduler] : Scheduled tick execution request`, `${inTheFutureSeconds.toFixed(2)}s`);
                
                        const continuationOwnerId = ctx.currentExecutionId;
                        const { isEdpLock, isIdpLock, targetEdpQueue } = this.parseLockKey(ctx.lockKey);
                
                        try {
                            await this.triggerSelfInvocation({
                                continuationOwnerId,
                                isEdpLock,
                                isIdpLock,
                                pooler,
                                queue,
                                delaySec : inTheFutureSeconds,
                                targetEdpQueue : targetEdpQueue,
                                isWakeUp : true
                            })
                        }
                        catch (err) {
                            await this.storage.repository.clearWakeup(queue);
                            throw err;
                        }
                    }
                
                    PulsarEventBus.emit("tick:cycle-completed", { queue, cycles: 1 });
                })
            },
        })
        
        return;
    }

    public override async handleCycleCompletion(ctx : IRuntimeExecutionContext) {
        let idpInvoked = false;
        let continuationScheduledForCurrentLock = false;
        const continuationOwnerId = ctx.currentExecutionId;

        const { isEdpLock, isIdpLock, targetEdpQueue } = this.parseLockKey(ctx.lockKey);
        
        for (const { queue, pooler } of ctx.getActiveQueues()) {
            try {
                if(pooler == "interval-driven-pooler" && idpInvoked) continue;
                if (isEdpLock && queue !== targetEdpQueue) continue;
                
                const metrics = await this.queueService.getSingleQueueMetrics(queue);

                if (!metrics || !metrics.queueName) {
                    this.logger.error(`[Pulsar] : Failed to fetch metrics for ${queue}. Halting queue.`);
                    this.logger.error(JSON.stringify(metrics));
                    ctx.endTick(queue);
                    continue;
                }

                const cleanupEventDrivenPooler = async () => {
                    const lockKey = `lock:edp:${queue}`;
                    const released = await this.storage.repository.releaseQueueLock(lockKey, this.runtimeContext.currentExecutionId);
                    if(released) await this.storage.repository.clearDispatchPending(lockKey);
                }

                if (metrics.total === 0) {
                    this.logger.log(`[Engine] : Queue ${queue} is empty (total: 0) using ${pooler} pooler. Halting tick.`)

                    if(pooler == "event-driven-pooler") {
                        await cleanupEventDrivenPooler();
                        await this.storage.ops.resetDispatchLockWindow(queue);
                        continue;
                    }
                }

                const totalJobs = metrics.total;

                if (metrics.readyJobs === 0 && metrics.delayedJobs > 0 && metrics.nextVisibleAt) {
                    const delayMs = metrics.nextVisibleAt - Date.now();

                    if (delayMs > 0) {
                        const { maxNextTickDelayMs } = this.scheduler.getProfile(queue);

                        if (pooler == "event-driven-pooler") await cleanupEventDrivenPooler();

                        const targetMs = metrics.nextVisibleAt + 1000;
                        const waitMs = targetMs - Date.now();
                        const claimed = await this.storage.repository.claimWakeup(queue, targetMs, waitMs + 10000);

                        if (!claimed) {
                            this.logger.log(`[Isolate Runtime] : Wakeup already pending for ${queue} at or before target. Skipping.`);
                            continue;
                        }
                        
                        if (delayMs > maxNextTickDelayMs) {
                            this.logger.log(`[Isolate Runtime] : Delayed jobs for ${queue} (${Math.ceil(delayMs / 1000)}s) already handed to future schedule.`);
                        }

                        const wakeupDelaySec = Math.ceil(waitMs / 1000);

                        try {
                            await this.triggerSelfInvocation({
                                queue,
                                pooler,
                                delaySec : wakeupDelaySec,
                                continuationOwnerId,
                                isIdpLock,
                                isEdpLock,
                                targetEdpQueue,
                                isWakeUp : true
                            })
                        }
                        catch (err) {
                            this.logger.error(`[Isolate Runtime] : Self invoke failed.`, JSON.stringify(err));
                            await this.storage.repository.clearWakeup(queue);
                            throw err;
                        }
                
                        if (pooler == "interval-driven-pooler") idpInvoked = true;

                        this.logger.log(`[Isolate Runtime] : Delayed jobs exist for ${queue}. Lock released, wakeup scheduled in ${wakeupDelaySec}s.`);
                        continue;
                    }
                }

                const shouldInvoke = await this.storage.repository.evaluateDeadRun(
                    queue,
                    pooler,
                    totalJobs,
                    continuationOwnerId,
                    15000
                )

                if (!shouldInvoke) {
                    this.logger.log(`[Engine] : Should not invoke for ${queue}. Skipping.`);
                    continue;
                }

                const selfInvocationIntervalSec : number = config.get("engine.selfInvocationIntervalSec") ?? 1;
                const isV8Isolate = config.get('runtime') == PulsarRuntime.V8_ISOLATE;

                let delaySec = selfInvocationIntervalSec;

                if(isV8Isolate && config.raw.isolate) {
                    const isolate = config.raw.isolate;
                    const remainingTimeSec = isolate.remainingTimeSec;

                    const MIN_EXECUTION_TIME_SEC = this.minBootRequirementSec;

                    const REQUIRED_BUDGET_SEC = selfInvocationIntervalSec + MIN_EXECUTION_TIME_SEC;

                    if (remainingTimeSec < REQUIRED_BUDGET_SEC) {
                        this.logger.log(
                            `[EngineRuntime] : Isolate remaining time (${remainingTimeSec.toFixed(3)}s) is insufficient ` +
                            `for self-invocation (${selfInvocationIntervalSec}s delay + ${MIN_EXECUTION_TIME_SEC}s min work). Triggering restart.`
                        );

                        await this.handleRestart(ctx);
                        return true;
                    }
                    const maxAvailableDelay = Math.max(1, remainingTimeSec - MIN_EXECUTION_TIME_SEC);
                    delaySec = Math.min(selfInvocationIntervalSec, maxAvailableDelay);
                }
                
                const stateUpdate = await this.triggerSelfInvocation({
                    queue,
                    pooler,
                    delaySec,
                    continuationOwnerId,
                    isIdpLock,
                    isEdpLock,
                    targetEdpQueue
                })

                if (stateUpdate.idpInvoked) idpInvoked = true;

                if (stateUpdate.continuationScheduledForCurrentLock) {
                    continuationScheduledForCurrentLock = true;
                }
            }
            catch (error) {
                this.logger.log(`[deadRun] : Error checking queue ${queue}:`, error);
            }
        }
        
        return continuationScheduledForCurrentLock;
    }

    public override async handleRestart(ctx : IRuntimeExecutionContext) {
        let idpInvoked = false;
        const continuationOwnerId = ctx.currentExecutionId;
        const selfRestartIntervalSec = config.get("engine.selfRestartIntervalSec");

        const activeQueues = ctx.getActiveQueues();

        for (const { queue, pooler } of activeQueues) {
            
            if(pooler == "interval-driven-pooler" && idpInvoked) continue;

            const headers : Record<string, string> = {
                'content-type': 'application/json',
                'x-last-execution-id' : continuationOwnerId,
                'x-last-execution-at' : new Date().toISOString(),
                'x-execution-owner' : 'engine',
                'x-restart' : 'true',
                'x-pooler' : pooler,
                'x-target-queue' : queue
            };

            this.logger.log(`(${pooler}) : invoking engine via restartTick (${selfRestartIntervalSec})`);

            if(pooler == "interval-driven-pooler") idpInvoked = true;

            const lockKey = ctx.lockKey;

            await this.storage.repository.releaseQueueLock(lockKey, ctx.isolateId);
            await this.storage.ops.addRestart(activeQueues);

            await this.queueService.triggerUrl({
                url: config.get('engine.selfURL'),
                headers,
                delaySeconds: selfRestartIntervalSec
            });

            await this.storage.ops.updateRestartOwnership(queue, 'handled_by_engine');
        }
    }

    public override async onTimeExceed(ctx : IRuntimeExecutionContext) {
        this.logger.log(`[IsolateRuntime] : Runtime Level Time Exceeded. Ending All Active Ticks.`);

        for(const { queue } of ctx.getActiveQueues()) {
            PulsarEventBus.emit("tick:time-exceeded", { queue, elapsedMs : this.deps.clock.getElapsedTotalTime()});
        }
    }

    public override async purgeTimersAndAwaitPromises(queue : string) {
        this.deferredTickEvaluator.stopRuntimeWatchdog();
        queue ? this.deferredTickEvaluator.clearTimer(queue) : this.deferredTickEvaluator.clearAllTimers();
        await this.resolvePromiseCallbacks();
    }

    private parseLockKey(currentLockKey? : string) {
        const isEdpLock = currentLockKey?.startsWith(`lock:edp:`) ?? false;
        const isIdpLock = currentLockKey === `lock:idp`;
        const targetEdpQueue = isEdpLock ? currentLockKey?.replace(`lock:edp:`, "") ?? null : null;

        return { isEdpLock, isIdpLock, targetEdpQueue };
    }
}