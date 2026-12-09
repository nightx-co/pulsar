// deno-lint-ignore-file no-sloppy-imports
import { PostgresDriver, RedisDriver, PulsarUnifiedStorage, HttpWorker } from "@nightx.co/pulsar-client";
//import { HttpWorker } from "@nightx.co/pulsar-client/class";

const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : "host.docker.internal:6379",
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

const queue = "q_2";
const API_KEY = "MMvGnFbCs7gpFaO31SOmvz4b82jEp1SVfoKLUAIIivqGXPoVDDeycjDfdwAOIkwx"; // Non-confidential

const httpWorker = new HttpWorker(queue, {
    apiKey : API_KEY,
    storage : unifiedStorage,
    concurrency : 1,
    logger : console
});

Deno.serve(async (req : Request) => {
    const response = await httpWorker.handle(req,
        async (job) => {
            // do something with the job ......
            job.ack(true);
        }
    )

    if(response) {
        return new Response(JSON.stringify({ message : response.message }), { headers : { 'Content-Type' : "application/json" }, status : response.status });
    }

    return new Response(JSON.stringify({ status : 'success' }), { headers : { 'Content-Type' : "application/json" } })
})