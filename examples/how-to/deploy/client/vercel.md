# Setup Pulsar Client in Vercel

## Import

```typescript
import { PostgresDriver, RedisDriver, PulsarUnifiedStorage, HttpWorker } from "@nightx.co/pulsar-client";
import { waitUntil } from "@vercel/functions";
```

## Define Storage, Queue, and Worker

Follow the same pattern as the AWS Lambda client guide.

## Handle Incoming Requests

```typescript
import { waitUntil } from "@vercel/functions";

export async function POST(req: Request) {
    waitUntil(worker.handle(req, async (job) => {
        job.ack(true);
    }));
    return new Response("Success", { status: 200 });
}
```
