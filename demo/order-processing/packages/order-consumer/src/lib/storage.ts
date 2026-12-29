import { PostgresDriver, PulsarUnifiedStorage, RedisDriver } from "@nightx.co/pulsar-client/storage";
import { postgresConnectionURI, redisConnectionURI } from "../../../infrastructure/lib/infra";

const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : redisConnectionURI,
})

const postgresDriver = new PostgresDriver({
    connectionString: postgresConnectionURI,
    connectionProtocol : 'tcp',
})

export const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})