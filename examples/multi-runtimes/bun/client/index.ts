import { PostgresDriver, RedisDriver, PulsarUnifiedStorage, Worker, shutdownListener } from "@nightx.co/pulsar-client";
import { POSTGRESSQL_TCP, REDIS_TCP, API_KEY } from "../../environment_vars";

const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : REDIS_TCP,
})

const postgresDriver = new PostgresDriver({
    connectionString: POSTGRESSQL_TCP,
    connectionProtocol : "tcp"
})

const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

const sharedOptions = { apiKey : API_KEY, storage : unifiedStorage, concurrency : 1, logger : console, wsConnectionString : 'http://localhost:9500' };

const fileConverterWorker = new Worker("file-converter-queue",
    async (job) => {
        job.ack(true);
    },
    sharedOptions
)

const fileCompressorWorker = new Worker("file-compressor-queue",
    async (job) => {
        job.ack(true);
    },
    sharedOptions
)

shutdownListener(fileConverterWorker);
shutdownListener(fileCompressorWorker);