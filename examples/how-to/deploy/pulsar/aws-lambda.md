# How to Deploy Pulsar in AWS Lambda

## Step 1: Create a Lambda Function

Create a new AWS Lambda function (Node.js/TypeScript). Use API Gateway as the trigger.

## Step 2: Write the Code

### Import Pulsar

```typescript
import { Pulsar, PulsarRuntime, createQueue } from "@nightx.co/pulsar";
import { RedisDriver, PostgresDriver, PulsarUnifiedStorage } from "@nightx.co/pulsar/storage";
import { createPulsarRequestHandler } from "@nightx.co/pulsar/server";
```

### Define Storage

For AWS Lambda, use TCP connections (not HTTP).

```typescript
const cacheStorage = new RedisDriver({
    protocol: "http",
    url: "your_redis_tcp_url",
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

### Define Queue

```typescript
const queue = createQueue({
    queue: "order_queue",
    type: "STANDARD",
    concurrency: 1,
    cycleTickLimit: 10,
    maxJobsPerTick: 10_0000,
    n: 10,
    sleep: 10,
    profile: "STANDARD",
    pooler: "interval-driven-pooler",
    interventionPolicy: "inherit",
    stateTransitionPolicy: { enabled: false },
    consumer: {
        type: "http",
        url: "your_consumer_function_url",
        headers: {
            "X-Amz-Invocation-Type": "Event",
        },
    },
});
```

### Create Engine

```typescript
const instanceId = "eu-central-1";
const apiKey = "your_api_key";

const getEngine = (instanceId: string): Pulsar => {
    return new Pulsar({
        instanceId,
        apiKey,
        runtime: PulsarRuntime.SERVERLESS_VM,
        storage: unifiedStorage,
        timeoutSec: 30,
        queues: [queue],
        swarmConfig: {
            maxGlobalConcurrency: 100,
            globalMaxJobsPerTick: 100_000,
        },
        engine: {
            selfURL: "your_lambda_function_url",
            selfInvocationMethod: "auto_using_pgnet",
            selfInvocationIntervalSec: 5,
            selfRestartIntervalSec: 60,
            healthCheckIntervalSec: 15,
            cycleTickLimit: 1000,
            tickConcurrency: "sequential",
        },
    });
};
```

### Create Request Handler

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
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { requestHandler } from "./setup";

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const response = await requestHandler.handle(event as any);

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

### Initialize Pulsar Configuration

Once deployed, send an initial POST request to `/validate_config` to trigger configuration reconciliation.

```bash
curl -X POST https://[your-api-gateway-url]/validate_config
```

## References

- [AWS Lambda Handler](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)
- [API Gateway Lambda Proxy Integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html)
