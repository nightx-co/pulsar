import { EventTriggerStrategy, Pulsar, PulsarRuntime, shutdownListener } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { fileCompressorQueue, fileConverterQueue } from "./Queues";
import { POSTGRESSQL_TCP, REDIS_TCP, API_KEY } from "../../environment_vars";

const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : REDIS_TCP,
})

const postgresDriver = new PostgresDriver({
    connectionString: POSTGRESSQL_TCP,
    connectionProtocol : "tcp"
})

const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

const instanceId = 'persistent-instance-bun';

const engine = new Pulsar({
    runtime : PulsarRuntime.PERSISTENT,
    instanceId : instanceId,
    apiKey : API_KEY,
    storage : unifiedStorage,
    queues : [
        fileConverterQueue,
        fileCompressorQueue
    ],
    swarmConfig : {
        maxGlobalConcurrency : 1000,
        globalMaxJobsPerTick : 100_000,
    },

    engine : {
        poolingIntervalMS : 500,
        
        healthCheckIntervalSec : 15,
        cycleTickLimit : 1000,
        tickConcurrency : "sequential",
    },

    eventTriggerStrategy : EventTriggerStrategy['POSTGRES_NOTIFY'],

    networkInterface : {
        mode : "hybrid",
        port : 9500,
    }
})

engine.start();

shutdownListener(engine);