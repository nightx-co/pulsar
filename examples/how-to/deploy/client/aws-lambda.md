# Setup Pulsar Client in AWS Lambda

## Import

```typescript
import { PostgresDriver, RedisDriver, PulsarUnifiedStorage, HttpWorker } from "@nightx.co/pulsar-client";
```

## Define Storage

```typescript
const cacheStorage = new RedisDriver({
    protocol: "http",
    connectionString: "your_redis_tcp_url",
    token : "example_token"
});

const postgresDriver = new PostgresDriver({
    connectionString: "postgresql://postgres:password@host:5432/postgres",
    connectionProtocol: "transactional",
});

const unifiedStorage = new PulsarUnifiedStorage({
    cache: cacheStorage,
    db: postgresDriver,
    strategy: "AUTO",
});
```

## Define Queue and API Key

```typescript
const queue = "q_5";
const API_KEY = "your_api_key";
```

## Initialize HttpWorker

```typescript
export const worker = new HttpWorker(queue, {
    apiKey: API_KEY,
    storage: unifiedStorage,
    concurrency: 1,
});
```

## Handle Incoming Requests

```typescript
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { worker } from "./setup";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const response = await worker.handle(event as any, async (job) => {
        console.log(`ack job: ${job.id}`);
        job.ack(true);
    });

    if (response) {
        return {
            statusCode: response.status,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message: response.message }),
        };
    }

    return {
        statusCode: 200,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Not Found" }),
    };
};
```

## References

- [AWS Lambda Handler](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)
