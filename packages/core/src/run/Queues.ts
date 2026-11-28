
import { createQueue } from "../helpers/defineQueue";

export const Queue1 = createQueue({
    queue: "q_5",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 5,
    maxJobsPerTick : 100_000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "interval-driven-pooler",
    stateTransitionPolicy : {
        enabled : false,
        idleThresholdTicks : 5,
        idleTimingProfile : { activeTickDelayMs : 100, saturatedTickDelayMs : 100, maxNextTickDelayMs : 400000, idleTickDelayMs : 100 }
    },
    interventionPolicy : "inherit",
    consumer : {
        type : "http",
        url : "http://localhost:3001"
    },
});

export const Queue2 = createQueue({
    queue: "q_6",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 20,
    maxJobsPerTick : 1000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "interval-driven-pooler",
    stateTransitionPolicy : { enabled : false },
    consumer : {
        type : "socket",
        //url : "http://localhost:3009"
    }
});


export const Queue3 = createQueue({
    queue: "order_processing_queue",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 10,
    maxJobsPerTick : 1000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",  // REALTIME | STANDARD | RELAXED | ULTRA_EFFICIENT | BALANCED |  CUSTOM
    pooler : "event-driven-pooler", // interval-driven-pooler(IDP) | event-driven-pooler(EDP)
    stateTransitionPolicy : {
        enabled : false,
    },
    consumer : {
        type : "http",
        url : "http://localhost:3001"
    }
});
