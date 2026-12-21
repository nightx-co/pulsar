import { Pulsar, PulsarRuntime, createQueue } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { createPulsarRequestHandler } from "@nightx.co/pulsar/server";
import { PulsarLoggerIntegrations } from "@nightx.co/pulsar/integrations";

import { API_KEY, POSTGRESSQL_TCP, REDIS_TCP } from '../../../environment_vars';

const Queue5 = createQueue({
    queue: "q_5",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 10,
    maxJobsPerTick : 10_0000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "interval-driven-pooler",
    interventionPolicy : "inherit",
    stateTransitionPolicy : { enabled : false },
    consumer : {
        type : "http",
        url : "http://localhost:3000/dev",
        headers : { "Authorization": `Bearer SUPABASE_ANON_KEY}` },
        optimizePayload : false
    }
})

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

const instanceId = 'serverless-lambda-instance-1';
const apiKey = API_KEY;

const getEngine = (instanceId : string) : Pulsar => {
    return new Pulsar({
        instanceId,
        apiKey,
        runtime : PulsarRuntime.SERVERLESS_VM,
        storage : unifiedStorage,
        timeoutSec : 30,
        queues : [
            Queue5,
        ],
        swarmConfig : {
            maxGlobalConcurrency : 100,
            globalMaxJobsPerTick : 100_000,
        },
        engine : {
            selfURL : "http://host.docker.internal:4000/dev/test",
            selfInvocationMethod : "auto_using_pgnet",
            selfInvocationIntervalSec : 5,
            selfRestartIntervalSec : 60,
            healthCheckIntervalSec : 15,
            cycleTickLimit : 1000,
            tickConcurrency : "sequential"
        },
        integrations : [PulsarLoggerIntegrations],
        logger : console
    })
}

export const requestHandler = createPulsarRequestHandler({
    getEngine,
    instanceId,
    unifiedStorage,
    apiKey
})