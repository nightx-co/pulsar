// deno-lint-ignore-file no-sloppy-imports
import { createQueue } from "@nightx.co/pulsar";

export const Queue1 = createQueue({
    queue: "q_1",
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
    deadLetterQueue : "dlq_q_1",
    consumer : {
        type : "http",
        url : "http://host.docker.internal:9999/client",
        headers : { "Authorization": `Bearer SUPABASE_ANON_KEY}` }
    }
});

export const Queue2 = createQueue({
    queue: "q_2",
    type : "STANDARD",
    concurrency: 1,
    cycleTickLimit : 10,
    maxJobsPerTick : 10_0000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "event-driven-pooler",
    interventionPolicy : "inherit",
    stateTransitionPolicy : { enabled : false },
    deadLetterQueue : "dlq_q_1",
    consumer : {
        type : "http",
        url : "http://host.docker.internal:9999/client-2",
        headers : { "Authorization": `Bearer SUPABASE_ANON_KEY}` }
    }
});