# Setup Pulsar Client in AWS Lambda

## Import

We will start by importing the Pulsar client classes and storage drivers.

```typescript
import {
  PostgresDriver,
  RedisDriver,
  PulsarUnifiedStorage,
  HttpWorker,
} from "@nightx.co/pulsar-client";
```

For most edge and serverless runtimes, it is generally recommended to use the `HttpWorker`.

However, if the storage cannot be initialized inside the consumer or client-side function due to certain constraints, a `DependentWorker` should be used instead of an `HttpWorker`.

The `DependentWorker` is significantly slower and is generally not recommended. However, if the storage cannot be initialized on the consumer side, it may be the most practical approach.

The `DependentWorker` generally provides lower throughput. If the throughput requirements and the number of operations per second are relatively low, it can work well.

You can refer to the following documentation to understand when and where to use each worker:

- [When to Use a Dependent Worker](./dependent-worker.md)

## Define Storage

```typescript
const cacheStorage = new RedisDriver({
  protocol: "http", // Must use HTTP for serverless runtimes
  url: "your_redis_http_url", // HTTP endpoint
  token: "example_token",
});

const postgresDriver = new PostgresDriver({
  connectionString: "postgresql://postgres:password@host.docker.internal:5432/postgres", // Must use a pooler connection string to avoid exhausting database connections
  connectionProtocol: "transactional", // Never use TCP on serverless runtimes
});

// Must match the Pulsar instance storage configuration, if Redis is added there, add it here as well.
const unifiedStorage = new PulsarUnifiedStorage({
  cache: cacheStorage,
  db: postgresDriver,
  strategy: "AUTO",
});
```

## Define Queue and API Key

The queue name must match the target queue configured in the Pulsar instance.

If the queue name does not match the queue specified in the Pulsar instance's consumer configuration, the worker may fail to acknowledge the job and deregister the targeted worker. This can lead to repeated restarts or potentially a complete halt of the engine.

```typescript
const queue = "q_5";
```

The API key must be identical in both the Pulsar instance and the client.

```typescript
const API_KEY = "your_api_key";
```

## Initialize HttpWorker

The `HttpWorker` can be initialized either outside or inside the request handler.

```typescript
export const worker = new HttpWorker(queue, {
  apiKey: API_KEY,
  storage: unifiedStorage,
  concurrency: 1,
  logger : console, // A custom logger can be integrated in the same way as the Pulsar engine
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
- [API Gateway Lambda Proxy Integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html)
