import { EventTriggerStrategy, Pulsar, PulsarRuntime } from "@nightx.co/pulsar";
import { unifiedStorage } from "./storage";
import { orderQueue } from "./queues";
import { configDotenv } from "dotenv";
configDotenv();

const PULSAR_API_KEY = process.env.PULSAR_API_KEY as string;

export const engine = new Pulsar({
    runtime: PulsarRuntime.PERSISTENT,
  
    storage: unifiedStorage,
    
    queues: [
        orderQueue
    ],
  
    apiKey: PULSAR_API_KEY,
    instanceId: 'persistent-instance-node',
  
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
        port: 9001,
    },
  
    eventTriggerStrategy: EventTriggerStrategy.POSTGRES_NOTIFY,
})