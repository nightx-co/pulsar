import sha256 from "js-sha256";
import { PulsarCore } from "./PulsarBaseService.ts";
import { EventSubscriptionModule } from "../subsys/events/EventSubscriptionModule.module.ts";
import { createRuntimeCacheStorage, type RuntimeCacheStorage } from "../subsys/RuntimeCacheStorage.ts";
import { PulsarEventBus } from "./PulsarEventBus.ts";
import { config } from "./ConfigurationStore.ts";

import type { ConfigForRuntime, PulsarRuntimeType } from "../types/runtime.types.ts";
import type { TimingProfile, TimingProfileType } from "../static/TimingProfile.ts";

import type { EngineQueuesConfig } from "../types/queue.types.ts";
import type { IRuntimeExecutionContext } from "../runtimes/runtimeTypes.ts";
import { withTimeout } from "../helpers/withTimeout.ts";

export type ShutdownSource = 'CYCLE' | 'SIGNAL';
export type SpawnerAlgorithm = "ROUND_ROBIN" | "LEAST_CONNECTIONS" | "CBS";

/**
 * Main orchestrator engine for Pulsar across V8 isolates, serverless functions, and persistent runtimes.
 * Coordinates queue execution, timing profiles, runtime strategies, lifecycle gating, and graceful shutdown.
*/
export class Pulsar<R extends PulsarRuntimeType = PulsarRuntimeType> extends PulsarCore {

    private isolateId : string;
    private currentExecutionId : string;
    private lockKey : string;

    private eventSubscriptionModule : EventSubscriptionModule;
    private memory : RuntimeCacheStorage;

    // Tracks the in flight shutdown() chain kicked off by an emitted event
    // so the HTTP handler can await it before the response returns.
    private shutdownPromise : Promise<void> | null = null;
    private gracefulShutdownPromise : Promise<void> | null = null;
    private shuttingDown = false;

    private lifecyclePromise : Promise<void> | null = null;
    private resolveLifecycle : (() => void) | null = null;

    private runtimeTimeExceededInvoked : boolean = false;
    private activeQueues = new Set<EngineQueuesConfig>();

    constructor (private baseConfig : ConfigForRuntime<R> & { runtime : R }) {
        super(baseConfig);

        if(!this.isV8Isolate) this.isolateId = crypto.randomUUID();
        else this.isolateId = this.V8Isolate.id;

        if(this.isV8Isolate) {
            this.currentExecutionId = this.V8Isolate.get('current_execution_id')!;
            this.lockKey = this.V8Isolate.get('lock_key')!;
        }
        else {            
            this.currentExecutionId = this.generateCurrentExecutionIdFromConfig();
            this.lockKey = 'lock-template-static-defination-for-non-v8';
        }

        this.tickController.initializeState();
        this.runtimeStrategy.onBoot(this.executionContext);
        
        this.eventSubscriptionModule = new EventSubscriptionModule({
            tickController : this.tickController,
            runtimeStrategy : this.runtimeStrategy,
            executionContext:  this.executionContext,
            storage : this.storage,
            queueService : this.queueService,
            shutdown: () => this.shutdown()
        })

        this.eventSubscriptionModule.start();
        this.memory = createRuntimeCacheStorage();

        /*
            ALTHOUGH TICK LEVEL TIME CHECKS RUN TO DETERMINE WHETHER TO CONTINUE EXECUTING THE NEXT TICK OR STOP THE TICK PROCESS,
            NORMAL TICK EXECUTION BECOMES SLOWER WHEN THE QUEUE PROFILE IS SET TO ULTRA_EFFICIENT OR RELAXED.
            AS THE INTERVAL BETWEEN TICKS INCREASES, THE RISK OF RUNNING OUT OF TIME RISES AND MID-EXECUTION TERMINATION CAN OCCUR.
            PLACING THIS COUNTDOWN WATCHDOG IN THE CLOCK MODULE ALLOWS IT TO INVOKE THE CALLBACK UPON EXPIRATION, NOTIFYING THE
            RUNTIME METHOD SO THE RUNTIME CAN TAKE ACTION, SUCH AS ENDING THE TICK PROCESS, WITH GREATER ACCURACY.
        */
        void this.clock.registerRemainingTimeWatchdog(() => {
            if(this.runtimeTimeExceededInvoked) return;
            this.runtimeTimeExceededInvoked = true;

            return this.runtimeStrategy.onTimeExceed(this.executionContext).catch((err) => {
                this.logger.error(`[Engine] : encountered error during invoking this.runtimeStrategy.onTimeExceed(args)`, err);
            })
        })
    }

    public async start() {
        await this.unifiedTransportManager.bootAll();
        await config.reconcileConfiguration(this.storage.ops);

        this.tickController.initializeState();
        this.configureQueueProfiles();
        await this.runtimeStrategy.onStart(this.executionContext);

        /*
            IF NOTHING STARTED A SHUTDOWN AND THERE ARE NO ACTIVE QUEUES LEFT, RELEASE THE
            LIFECYCLE GATE NOW SO awaitPendingShutdown() DOES NOT SIT STUCK WAITING ON A
            shutdown() THAT WILL NEVER RUN, LIKE A NO OP STARTUP OR A PATH THAT FINISHES
            WITHOUT TRIGGERING CYCLE SHUTDOWN.

            IN THE FUTURE THIS EDGE CASE MIGHT BE HANDLED BETTER AND THIS PART WILL BE REMOVED.
        */
        if (!this.shutdownPromise && this.activeQueues.size === 0) {
            if (this.runtimeStrategy.shouldShutdownOnCycleComplete) await this.shutdown('CYCLE');
            else this.releaseLifecycle();
        }
    }

    public async triggerQueue(queue : string) {
        const targetQueue = this.queues.find(q => q.queue === queue);
        if(!targetQueue) throw new Error("[Pulsar] Target queue is missing.");

        this.logger.log(`[Pulsar] : Event-driven trigger for (${queue})`);

        await this.validateConfiguration();

        await this.runTick(targetQueue);
    }

    public async validateConfiguration() {
        const status = await config.reconcileConfiguration(this.storage.ops);
        return { status : 200, message : status }
    }

    private configureQueueProfiles() {
        for (const config of this.queues) {
            const profile = (config as any).profile as TimingProfileType | TimingProfile || 'REALTIME';
            this.scheduler.registerQueueProfile(config.queue, profile);
        }
    }

    private async runTick(queueConfig : EngineQueuesConfig) {
        this.activeQueues.add(queueConfig);
        return await this.tickController.runTick(queueConfig);
    }

    public beginLifecycle() {
        if (!this.runtimeStrategy.shouldShutdownOnCycleComplete) return;
        if (this.resolveLifecycle) return;
    
        this.shutdownPromise = null;
        this.lifecyclePromise = new Promise<void>((resolve) => {
            this.resolveLifecycle = resolve;
        });
    }

    public releaseLifecycle() {
        const resolve = this.resolveLifecycle;
        this.resolveLifecycle = null;
        resolve?.();
    }

    public async shutdown (source : ShutdownSource = 'CYCLE') {
        this.shutdownPromise ??= this.doShutdown(source).finally(() => this.releaseLifecycle());
        return this.shutdownPromise;
    }

    private async doShutdown(source : ShutdownSource) {
        this.logger.log(`Engine Shutdown ⚠️.`);

        this.eventSubscriptionModule.removeRegisteredEvents();

        if(this.unifiedTransportManager) {
            await this.unifiedTransportManager.shutdownAll();
        }

        let continuationScheduled = false;

        if (source === 'CYCLE') {
            continuationScheduled = await this.runtimeStrategy.handleCycleCompletion(this.executionContext);
        }
        
        this.clock.stopRemainingTimeWatchdog();
        await this.tickController.shutdown();
        await withTimeout(this.runtimeStrategy.purgeTimersAndAwaitPromises(), 3000, 'scheduler callbacks', this.logger, "Shutdown");

        // deadRun decides whether a continuation is being scheduled for THIS
        // lock's queue(s). If yes, the lock must stay held under this instanceId
        // until the continuation lands and renews it — releasing now would open
        // a window for an unrelated request to win the lock first.
        if (!continuationScheduled) {
            await this.releaseExecutionLock(this.lockKey, this.currentExecutionId);
            await this.storage.ops.resetDispatchLockWindow();
        }

        await this.storage.ops.unsubscribeAllDatabaseEvents();
        await this.storage.ops.pingHealthCheck();
        await this.storage.disconnect();
    }

    public async gracefulShutdown() : Promise<void> {
        if (this.gracefulShutdownPromise) {
            return this.gracefulShutdownPromise;
        }

        /*
            Graceful shutdown must stay serialized until completion so all teardown steps finish before exiting.
            Storing graceShutdownPromise keeps in flight work tracked across async ticks.
        */

        this.gracefulShutdownPromise ??= (async () => {
            try {
                this.logger.log("[Pulsar] : Initiating graceful shutdown...");
        
                this.shuttingDown = true;
                await this.tickController.shutdown();
                this.clock.stopRemainingTimeWatchdog();
        
                const deadline = Date.now() + 2000;
                
                while (!this.shutdownPromise && Date.now() < deadline) {
                    await new Promise<void>((r) => setTimeout(r, 25));
                }
        
                await this.shutdown('SIGNAL');
                await this.awaitPendingShutdown();
            }
            catch (error) {
                this.logger.error('[Pulsar] : Graceful shutdown failed', error);
                throw error;
            }
        })()
        
        return this.gracefulShutdownPromise;
    }

    public async scheduleRestart(queue : string) {
        if(queue) {
            const targetQueue = this.queues.find(q => q.queue == queue);
            if(targetQueue) {
                this.activeQueues.add(targetQueue);
            }
        }

        const activeQueues = Array.from(this.activeQueues.values());

        await this.releaseExecutionLock(this.lockKey, this.isolateId);
        await this.storage.ops.addRestart(activeQueues);
        //await this.tickController.restartTick(activeQueues);

        await this.runtimeStrategy.handleRestart(this.executionContext);

        await this.storage.ops.updateRestartOwnership(queue, 'handled_by_engine');
    }

    public async restartForSameIsolate(headers : Record<string, string>) {
        let delaySeconds = 30;
        
        if(this.isV8Isolate) {
            const isolate = this.V8Isolate;
            const timeRemaining = isolate.remainingTimeSec;
            delaySeconds = timeRemaining + 5;
        }

        this.logger.log(`Estimated Restart in (${delaySeconds})S`);

        await this.queueService.triggerUrl({
            url: config.get('engine.selfURL'),
            headers,
            delaySeconds
        });
    }

    private get executionContext () : IRuntimeExecutionContext {
        const self = this;

        return {
            get lockKey() { return self.lockKey; },
            get currentExecutionId() { return self.currentExecutionId; },
            get isolateId() { return self.isolateId; },
            get isShuttingDown() { return self.shuttingDown; },
    
            getActiveQueues: () => Array.from(self.activeQueues.values()),
            runTick: (queueConfig) => self.runTick(queueConfig),
            endTick: (queueName) => self.tickController.endTick(queueName)
        }
    }

    public setCurrentExecutionId(id : string) {
        this.currentExecutionId = id;
    }

    private generateCurrentExecutionIdFromConfig() {
        const queuesWithPooler = this.baseConfig.queues.map(q => `${q.queue}:${q.pooler}`).join(',');
        return sha256(queuesWithPooler);
    }
    
    public async awaitPendingShutdown() {
        if (this.lifecyclePromise) await this.lifecyclePromise;
        await PulsarEventBus.drain();
        if (this.shutdownPromise) await this.shutdownPromise;
        this.lifecyclePromise = null;
    }

    public async deleteScheduledRestart(queue : string | '__GLOBAL__') {
        await this.storage.ops.deleteRestart(queue);
    }

    public async acquireExecutionLock(lockKey : string, ownerId : string, ttlMs : number) {
        return await this.storage.repository.acquireQueueLock(lockKey, ownerId, ttlMs);
    }

    public async releaseExecutionLock(lockKey : string, ownerId : string) {
        return await this.storage.repository.releaseQueueLock(lockKey, ownerId);
    }
}