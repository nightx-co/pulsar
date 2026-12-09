import { PostgresDriver, PulsarUnifiedStorage, RedisDriver } from "@nightx.co/pulsar/storage";
import { configDotenv } from "dotenv";
configDotenv();

const postgresDriver = new PostgresDriver({
    connectionProtocol : "tcp",
    connectionString : process.env.POSTGRES_CONNECTION_URL as string,
})
  
const cacheStorage = new RedisDriver({
    protocol : "tcp",
    connectionString : process.env.REDIS_CONNECTION_URL as string,
})
  
export const unifiedStorage = new PulsarUnifiedStorage({
    cache : cacheStorage,
    db : postgresDriver,
    strategy : "AUTO",
})

async function healthCheck() {
    const res = await unifiedStorage.healthCheck();
    console.log(res)
}

healthCheck()