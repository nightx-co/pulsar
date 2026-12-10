# How to Deploy Pulsar in Vercel

## Step 1: Create a Vercel Function

Create a new Vercel Function (Node.js/TypeScript).

## Step 2: Write the Code

### Import Pulsar

```typescript
import { Pulsar, PulsarRuntime, createQueue } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { createPulsarRequestHandler } from "@nightx.co/pulsar/server";
import { waitUntil } from "@vercel/functions";
```

### Define Storage

```typescript
const cacheStorage = new RedisDriver({
    protocol: "http",
    url: "your_redis_url",
    token: "your_token",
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

### Create Engine and Request Handler

Follow the same pattern as the AWS Lambda guide, using `PulsarRuntime.SERVERLESS_VM` and `timeoutSec`.

```typescript
export const requestHandler = createPulsarRequestHandler({
    getEngine,
    instanceId,
    unifiedStorage,
    apiKey,
});
```

### Handle Incoming Requests

```typescript
import { waitUntil } from "@vercel/functions";

export async function POST(req: Request) {
    waitUntil(requestHandler.handle(req));
    return new Response("Success", { status: 200 });
}
```

### Initialize Pulsar Configuration

```bash
curl -X POST https://[your-vercel-url]/validate_config
```
