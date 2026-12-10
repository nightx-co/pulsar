# How to Deploy Pulsar in Netlify

## Step 1: Create a Netlify Function

Create a new Netlify Function (Node.js/TypeScript).

## Step 2: Write the Code

### Import Pulsar

```typescript
import { Pulsar, PulsarRuntime, createQueue } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { createPulsarRequestHandler } from "@nightx.co/pulsar/server";
```

### Handle Incoming Requests

```typescript
import type { Context } from "@netlify/functions";

export default async (req: Request, context: Context) => {
    context.waitUntil(requestHandler.handle(req));
    return new Response("Done!", { status: 200 });
};
```

### Initialize Pulsar Configuration

```bash
curl -X POST https://[your-netlify-url]/validate_config
```
