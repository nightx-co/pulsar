import { createQueue } from "@nightx.co/pulsar";

export const orderQueue = createQueue({
    queue : "order_processing_queue",
    type : "STANDARD",
    concurrency : 1,
    cycleTickLimit  : 100,
    maxJobsPerTick : 100_000,
    n : 10,
    sleep : 10,
    profile : "STANDARD",
    pooler : "interval-driven-pooler",
    stateTransitionPolicy : {
        enabled : false,
        idleThresholdTicks : 5,
        idleTimingProfile : "RELAXED"
    },
    interventionPolicy : "inherit",
    consumer : {
        type : "socket",
        optimizePayload : true
    }
})