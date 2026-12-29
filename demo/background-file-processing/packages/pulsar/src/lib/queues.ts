import { createQueue } from "@nightx.co/pulsar";

export const fileZipperQueue = createQueue({
    queue : "file-zipper",
    type : "STANDARD",
    concurrency : 1,
    cycleTickLimit  : 100,
    maxJobsPerTick : 100_000,
    n : 10,
    sleep : 10,
    profile : "STANDARD",
    pooler : "event-driven-pooler",
    stateTransitionPolicy : { enabled : false },
    interventionPolicy : "inherit",
    consumer : {
        type : "socket",
        optimizePayload : true
    }
})