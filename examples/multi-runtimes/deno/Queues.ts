import { createQueue } from "npm:@nightx.co/pulsar";

export const denoQueue = createQueue({
    queue: "q_1",
    type : "STANDARD",
    concurrency: 10,
    cycleTickLimit : 10,
    maxJobsPerTick : 1000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler : "interval-driven-pooler",
    consumer : {
        type : "http",
        url : "http://localhost:9999/test-f",
        headers : { "Authorization": `Bearer SUPABASE_ANON_KEY}` }
    }
})