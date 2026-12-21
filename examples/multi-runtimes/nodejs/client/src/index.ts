import { PostgresDriver, RedisDriver, PulsarUnifiedStorage, Worker, shutdownListener } from "@nightx.co/pulsar-client";
import { configDotenv } from "dotenv";
configDotenv();

console.log(`process.env.PULSAR_API_KEY : ${process.env.PULSAR_API_KEY}`);

const postgresDriver = new PostgresDriver({
    connectionProtocol : "tcp",
    connectionString : process.env.POSTGRES_CONNECTION_URL as string,
})
  
const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : process.env.REDIS_CONNECTION_URL as string,
})

const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

const queue = "q_6";

const worker = new Worker(queue,
    async (job) => {
        job.ack(true);
    },
    { apiKey : process.env.PULSAR_API_KEY as string, storage : unifiedStorage, concurrency : 1, wsConnectionString : 'ws://127.0.0.1:9001', logger : console }
)


shutdownListener(worker);