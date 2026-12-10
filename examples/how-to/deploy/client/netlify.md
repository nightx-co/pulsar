# Setup Pulsar Client in Netlify

## Handle Incoming Requests

```typescript
import type { Context } from "@netlify/functions";

export default async (req: Request, context: Context) => {
    context.waitUntil(worker.handle(req, async (job) => {
        job.ack(true);
    }));
    return new Response("Done!", { status: 200 });
};
```
