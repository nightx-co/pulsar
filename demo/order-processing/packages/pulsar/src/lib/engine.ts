import { EventTriggerStrategy, Pulsar, PulsarRuntime } from "@nightx.co/pulsar";
import { unifiedStorage } from "./storage";
import { orderQueue } from "./queues";
import { configDotenv } from "dotenv";
configDotenv();

if(!process.env.PULSAR_API_KEY) {
    // validation if needed
}

export const engine = new Pulsar({
    runtime: PulsarRuntime.PERSISTENT,
  
    storage: unifiedStorage,
    
    queues: [
        orderQueue
    ],
  
    apiKey: process.env.PULSAR_API_KEY as string,
    instanceId: 'persistent-instance--1',
  
    swarmConfig: {
        maxGlobalConcurrency: 1000,
        globalMaxJobsPerTick: 100_000,
    },
  
    engine: {
        cycleTickLimit: 1000,
        tickConcurrency: "sequential",
        interventionPolicy: "disabled",
        healthCheckIntervalSec: 15,
    },
  
    networkInterface: {
        mode: "hybrid",
        port: 4500,
    },
  
    eventTriggerStrategy: EventTriggerStrategy.POSTGRES_NOTIFY,
})