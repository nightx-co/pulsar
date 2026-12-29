import { config } from "../../../service/ConfigurationStore";
import { LoggerService, type ILogger } from "../../LoggerService";
import { createRuntimeCacheStorage, type RuntimeCacheStorage } from "../../RuntimeCacheStorage";

import type { IEngineContext } from "../context/EngineContext";
import type { PulsarEventMap } from "../../../types/events.type";
import type { IRuntimeExecutionContext } from "../../../runtimes/runtimeTypes";

export class TickEventRepository {
    private readonly logger : ILogger;
    private memory : RuntimeCacheStorage;

    constructor(private readonly ctx : IEngineContext) {
        this.logger = new LoggerService();
        this.memory = createRuntimeCacheStorage();
    }

    public async onCycleCompleted({ queue } : PulsarEventMap["tick:cycle-completed"]) {
        const { runtimeStrategy, shutdown, tickController, executionContext } = this.ctx;
        
        if (runtimeStrategy.shouldShutdownOnCycleComplete) {
            await shutdown();
        }
        else {
            const queueConfig = config.raw.queues.find(q => q.queue === queue);
            if (!queueConfig) return;

            const runtimeExecutionId = this.memory.kv.get<string>("runtime_execution_id");
            if (!runtimeExecutionId) {
                this.logger.error(`[Persistent Runtime] : runtimeExecutionId could not be found. restart/shutdown might get affected.`);
                return;
            }

            const cleanupEventDrivenPooler = async () => {
                const lockKey = `lock:edp:${queue}`;
                await this.ctx.storage.repository.releaseQueueLock(lockKey, runtimeExecutionId);
                await this.ctx.storage.repository.clearDispatchPending(lockKey);
            }

            if(this.ctx.executionContext.isShuttingDown) {
                this.logger.log("[Pulsar Persistent] : Cycle completed. Shutting down because shutdown is already in progress.");
                this.memory.kv.set('storage-disconnect-ongoing', true);

                if(queueConfig.pooler == "event-driven-pooler") await cleanupEventDrivenPooler();

                await shutdown();
                return;
            }

            this.logger.log("[Pulsar Persistent] : Cycle completed. Resetting state for next execution round.");
            tickController.resetQueueState(queue);

            if (queueConfig.pooler === "event-driven-pooler") {
                await cleanupEventDrivenPooler();

                const metrics = await this.ctx.queueService.getSingleQueueMetrics(queue);
                if (!metrics) {
                    this.logger.warn(`[Pulsar Persistent] : No metrics returned for queue "${queue}". Skipping remaining cycle checks.`);
                    return;
                }

                if (metrics.total === 0) {
                    this.logger.log(`[Pulsar Persistent] : Queue "${queue}" is empty (total=0). Ending cycle early.`);
                    await this.ctx.storage.ops.resetDispatchLockWindow(queue);
                    this.logger.log(`[Pulsar Persistent] : Dispatch lock window reset for queue "${queue}", lock is now expired and new EDP dispatches can run immediately on the next trigger.`);
                    return;
                }
            }

            await executionContext.runTick(queueConfig);
        }
    }

    public async onForceRun({ queue, reason } : PulsarEventMap["tick:force-run"]) {
        this.logger.log(`[Tick] : Force executing tick for queue [${queue.queue}] Trigger Reason : ${reason}`);

        const runtimeContext = this.memory.references.get<IRuntimeExecutionContext>('runtime_context');
        if (!runtimeContext) {
            this.logger.error(`[ServerlessRuntime] : Context could not be found during onFutureSchedule. This will result in a silent halt of the engine.`);
            throw new Error(`[ServerlessRuntime] : Context could not be found during onFutureSchedule. This will result in a silent halt of the engine.`);
        }

        await runtimeContext.runTick(queue);
    }

    public onTickEnd({ queue, reason } : PulsarEventMap["tick:end"]) {
        this.logger.log(`[Tick] : Force stoping tick for queue [${queue}] (Trigger Reason : ${reason})`);
        this.ctx.tickController.endTick(queue);
    }

    public async onTimeExceeded({ queue } : PulsarEventMap["tick:time-exceeded"]) {
        this.logger.log(`[Tick] : Ending [${queue}] All Ticks due to time limit.`);
        this.ctx.tickController.endTick(queue);
    }

    public async onHealthCheckRequested() {
        this.logger.log(`Pulsar : Health checking ping at (${new Date().toISOString()})`);
        await this.ctx.storage.ops.pingHealthCheck();
    }
}