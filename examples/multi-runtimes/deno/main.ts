import { Pulsar, PulsarRuntime, EventTriggerStrategy } from "npm:@nightx.co/pulsar";
import { PostgresDriver, PulsarUnifiedStorage, RedisDriver } from "npm:@nightx.co/pulsar/storage";
import { denoQueue } from "./Queues.ts";

const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : "127.0.0.1:6379",
})

const postgresDriver = new PostgresDriver({
    connectionString: "postgresql://postgres:password@localhost:5432/postgres",
    connectionProtocol : "tcp"
})

const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

const engine = new Pulsar({
    runtime : PulsarRuntime.PERSISTENT,
    storage : unifiedStorage,
    instanceId : 'persistent-instance-deno',
    apiKey : 'MrT106vqM71tGEUFZw6YbXX1USnS6rogLiDsS85u6SBiu7rU', // Non-confidential
    queues : [
        denoQueue
    ],
    swarmConfig : {
        maxGlobalConcurrency : 1000,
        globalMaxJobsPerTick : 100_000,
    },
    engine : {
        poolingIntervalMS : 3 * 1000, // every 3s
        healthCheckIntervalSec : 15,
        cycleTickLimit : 1000,
        tickConcurrency : "sequential",
    },

    eventTriggerStrategy : EventTriggerStrategy.POSTGRES_NOTIFY,

    networkInterface : {
        mode : "websocket",
        port : 9500,
    },
})

engine.start();