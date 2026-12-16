# Setup Pulsar Client in Vercel

## Import

```typescript
import {
  PostgresDriver,
  RedisDriver,
  PulsarUnifiedStorage,
  HttpWorker,
} from "@nightx.co/pulsar-client";
import { waitUntil } from "@vercel/functions";
```

For most edge and serverless runtimes, it is generally recommended to use the `HttpWorker`.

However, if the storage cannot be initialized inside the consumer or client-side function due to certain constraints, a `DependentWorker` should be used instead of an `HttpWorker`.

The `DependentWorker` is significantly slower and is generally not recommended. However, if the storage cannot be initialized on the consumer side, it may be the most practical approach.

The `DependentWorker` generally provides lower throughput. If the throughput requirements and the number of operations per second are relatively low, it can work well.

You can refer to the following documentation to understand when and where to use each worker:

- [When to Use a Dependent Worker](./dependent-worker.md)

## Defining the Storage

```typescript
const cacheStorage = new RedisDriver({
  protocol: "http", // Must use HTTP for serverless runtimes
  url: "your_redis_url", // HTTP endpoint
  token: "your_token",
});

const postgresDriver = new PostgresDriver({
  connectionString: "postgresql://postgres:password@host.docker.internal:5432/postgres", // Must use a pooler connection string to avoid exhausting database connections
  connectionProtocol: "transactional", // Never use TCP on serverless runtimes
});

// Must match the Pulsar instance storage configuration, if Redis is added there, add it here as well.
const unifiedStorage = new PulsarUnifiedStorage({
  cache: cacheStorage, // Optional field
  db: postgresDriver,
  strategy: "AUTO",
});
```

## Defining the Queue and API Key

The queue name must match the target queue configured in the Pulsar instance.

If the queue name does not match the queue specified in the Pulsar instance's consumer configuration, the worker may fail to acknowledge the job and deregister the targeted worker. This can lead to repeated restarts or a complete halt of the engine.

```typescript
const queue = "order_queue";
```

The API key must be identical in both the Pulsar instance and the client.

```typescript
const API_KEY = "MMvGnFbCs7gpFaO31SOmvz4b82jEp1SVfoKLUAIIivqGXPoVDDeycjDfdwAOIkwx";
```

## Initialize the HttpWorker

Initialize `HttpWorker` either outside or inside the request handler.

```typescript
const httpWorker = new HttpWorker(queue, {
  apiKey: API_KEY,
  storage: unifiedStorage,
  concurrency: 1,
  logger : console, // A custom logger can be integrated in the same way as the Pulsar engine
});
```

## Handle Incoming Requests

Vercel Functions provide `waitUntil()` to execute background tasks without delaying the HTTP response.

It is recommended to use this mechanism when handling incoming requests. This allows the Function to return a response as soon as possible while continuing to process the request asynchronously.

```typescript
import { waitUntil } from "@vercel/functions";
import { httpWorker } from "./setup";

export async function POST(req: Request) {
  waitUntil(
    httpWorker.handle(req, async (job) => {
      await job.ack(true);
    }),
  );

  return new Response("Success", { status: 200 });
}
```

## References

- [Vercel Functions: waitUntil](https://vercel.com/changelog/waituntil-is-now-available-for-vercel-functions)
- [Setting Up a Consumer with a Dependent Worker in Serverless and Edge Runtimes](./dependent-worker.md)
