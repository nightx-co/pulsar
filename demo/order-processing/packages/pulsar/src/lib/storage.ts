import { PostgresDriver, PulsarUnifiedStorage, RedisDriver } from "@nightx.co/pulsar/storage";
import { postgresConnectionURI, redisConnectionURI } from "../../../infrastructure/lib/infra";

const postgresDriver = new PostgresDriver({
    connectionProtocol : "tcp",
    connectionString : postgresConnectionURI,
})
  
const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : redisConnectionURI,
})
  
export const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

async function healthCheck() {
    const res =await unifiedStorage.healthCheck();
    console.log(res)
}

healthCheck()