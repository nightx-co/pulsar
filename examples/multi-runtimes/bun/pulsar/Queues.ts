import { createQueue } from "@nightx.co/pulsar";

export const fileConverterQueue = createQueue({
    queue: "file-converter-queue",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 10,
    maxJobsPerTick : 1000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "event-driven-pooler",
    stateTransitionPolicy : { enabled : false },
    interventionPolicy : "inherit",
    consumer : {
        type : "socket",
    }
});

export const fileCompressorQueue = createQueue({
    queue: "file-compressor-queue",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 10,
    maxJobsPerTick : 1000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "interval-driven-pooler",
    stateTransitionPolicy : { enabled : false },
    interventionPolicy : "inherit",
    consumer : {
        type : "socket",
    }
});