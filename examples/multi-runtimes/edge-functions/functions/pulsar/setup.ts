// deno-lint-ignore-file no-sloppy-imports

import { Queue1, Queue2 } from "./Queues.ts";

import { IsolateInstance, Pulsar, PulsarRuntime } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { PulsarLoggerIntegrations, PulsarEventsIntegrations } from "@nightx.co/pulsar/integrations";
import { createPulsarRequestHandler } from "@nightx.co/pulsar/server";

const cacheStorage = new RedisDriver({
    connectionString : "host.docker.internal:6379",
    protocol : "tcp",
})

const postgresDriver = new PostgresDriver({
    connectionString: "postgresql://postgres:password@host.docker.internal:5432/postgres",
    connectionProtocol : "tcp"
})

const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

const instanceId = 'eu-central-1';
const apiKey = "MMvGnFbCs7gpFaO31SOmvz4b82jEp1SVfoKLUAIIivqGXPoVDDeycjDfdwAOIkwx"; // Non-confidential

const isolate = new IsolateInstance(60);

const getEngine = (instanceId : string) : Pulsar => {
    console.log(`engine get called`);
    return new Pulsar({
        instanceId,
        apiKey,
        runtime : PulsarRuntime.V8_ISOLATE,
        storage : unifiedStorage,
        isolate : isolate,
        queues : [
            //Queue1,
            Queue2
        ],
        swarmConfig : {
            maxGlobalConcurrency : 100,
            globalMaxJobsPerTick : 100_000,
        },
        engine : {
            selfURL : "http://host.docker.internal:9999/pulsar",
            selfInvocationMethod : "auto_using_pgnet",
            selfInvocationIntervalSec : 5,
            selfRestartIntervalSec : 60,
            healthCheckIntervalSec : 15,
            cycleTickLimit : 1000,
            tickConcurrency : "sequential"
        },
        integrations : [PulsarLoggerIntegrations, PulsarEventsIntegrations],
        logger : {
            log : console.log,
            error : console.error,
            warn : console.warn,
            debug : console.debug,
        }
    })
}

export const requestHandler = createPulsarRequestHandler({
    getEngine,
    instanceId,
    unifiedStorage,
    isolate,
    apiKey
})