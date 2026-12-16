# How to Deploy Pulsar in AWS Lambda

## Step 1: Create a Lambda Function

Create a new AWS Lambda function (Node.js/TypeScript). Use API Gateway as the trigger.

## Step 2: Write the Code

### Import Pulsar

First, import the required Pulsar classes and integrations into your Lambda function.

```typescript
import {
  Pulsar,
  PulsarRuntime,
  createQueue,
} from "@nightx.co/pulsar";

// Storage classes
import {
  RedisDriver,
  PostgresDriver,
  PulsarUnifiedStorage,
} from "@nightx.co/pulsar/storage";

// HTTP request handler
import {
  createPulsarRequestHandler,
} from "@nightx.co/pulsar/server";

// Optional integrations for custom logging and events
import {
  PulsarLoggerIntegrations,
  PulsarEventsIntegrations,
} from "@nightx.co/pulsar/integrations";
```

### Define the Storage

Next, define your storage configuration.

Redis is optional. However, adding Redis can improve throughput and reduce database load.

For AWS Lambda, TCP connections are used (not HTTP).

```typescript
const cacheStorage = new RedisDriver({
  protocol: "http", // Must use HTTP for serverless runtimes
  url: "your_redis_http_url", // HTTP endpoint
  token: "your_token",
});

const postgresDriver = new PostgresDriver({
  connectionString: "postgresql://postgres:password@host.docker.internal:5432/postgres", // Must use a pooler connection string to avoid exhausting database connections
  connectionProtocol: "transactional", // Never use TCP on serverless runtimes
});

const unifiedStorage = new PulsarUnifiedStorage({
  cache: cacheStorage, // Optional field
  db: postgresDriver,
  strategy: "AUTO",
});
```

### Define the Required Variables

Next, define the following variables.

```typescript
// Maximum execution timeout (in seconds) for the serverless function.
//
// Set this slightly lower than the runtime's actual execution timeout
// so Pulsar has time to hand off or sustain work before termination.
//
// Pulsar accounts for this limit using a safety buffer.
//
// If timeoutSec is significantly higher than the actual execution
// timeout, the function may be terminated before Pulsar can sustain
// its self-invocation process, which can cause restarts and delays.
//
// timeoutSec should match the execution timeout provided by the runtime.
//
// AWS Lambda provides up to 15 minutes (900 seconds) of execution time.

const timeoutSec = 30;

// Instance ID for this Pulsar instance.
//
// Multiple Pulsar instances can be deployed.
// Their instance IDs define their independent work processes.

const instanceId = "eu-central-1";

// A strong API key.
//
// All consumers using this Pulsar instance must use
// the same API key for authentication validation.

const apiKey = "MMvGnFbCs7gpFaO31SOmvz4b82jEp1SVfoKLUAIIivqGXPoVDDeycjDfdwAOIkwx";
```

### Create a Queue

Create a new file named `queue.ts` and define your queue.

```typescript
export const orderQueue = createQueue({
  queue: "order_queue",
  type: "STANDARD",
  concurrency: 1,
  cycleTickLimit: 10, // Keep it at 5–10 maximum when using multiple queues
  maxJobsPerTick: 10_0000,
  n: 10,
  sleep: 10,
  profile: "REALTIME",
  pooler: "interval-driven-pooler",
  interventionPolicy: "inherit",

  stateTransitionPolicy: {
    enabled: true,
    idleTimingProfile: "RELAXED",
  }, // Recommended for serverless runtimes and resource-constrained environments

  deadLetterQueue: "dlq_q_1", // Future patch

  consumer: {
    type: "http",
    url: "your_consumer_function_url",
    headers: {},
  },
});
```

### Create the Engine

The engine is created using a factory or wrapper function.

This is important because of Pulsar's internal lock mechanism. Invoking the engine consumes CPU time, so the wrapper allows Pulsar to conserve resources and wake the engine only when there is work to do.

The engine must be wrapped inside a wrapper function. The same applies to serverless runtimes.

```typescript
const getEngine = (instanceId: string): Pulsar => {
  return new Pulsar({
    instanceId, // Required
    apiKey, // Required
    runtime: PulsarRuntime.SERVERLESS_VM, // Required
    storage: unifiedStorage, // Required
    timeoutSec, // Required for serverless VM runtimes

    queues: [
      orderQueue,

      // Caution:
      // Adding more queues can increase the likelihood of
      // running out of CPU or memory (OOM) in your Lambda function
      // and reaching the execution timeout limit faster.
      //
      // For serverless runtimes, it is generally recommended to use
      // a maximum of 1–3 queues, with:
      // - cycleTickLimit: 5
      // - concurrency: 4 maximum
      // - n: 25 maximum
      //
      // These values may vary depending on your Lambda memory,
      // and CPU resources.
    ],

    swarmConfig: {
      maxGlobalConcurrency: 100,
      globalMaxJobsPerTick: 100_000,
    },

    engine: {
      selfURL: "your_lambda_function_url", // Required

      selfInvocationMethod: "auto_using_pgnet", // Optional

      selfInvocationIntervalSec: 5, // Default: 5 seconds

      // Default: 60 seconds.
      //
      // Do not lower this to 5–10 seconds.
      // The old isolate may take longer than 10 seconds to recycle.
      //
      // If misconfigured, the next restart request may reach
      // the same old isolate that is about to terminate.
      // In this case, Pulsar may stop completely until the
      // next watchdog restart request arrives.

      selfRestartIntervalSec: 60,

      healthCheckIntervalSec: 15, // How often health checks should occur

      cycleTickLimit: 1000,

      tickConcurrency: "sequential",
    },

    integrations: [
      PulsarLoggerIntegrations,
      PulsarEventsIntegrations,
    ], // Optional

    // Optional logger configuration.
    //
    // If you have a third-party logger such as Better Stack
    // or Grafana, you can use it to stream logs to your
    // provider instead of using console logging.

    logger: console
  });
};
```

### Create the Request Handler

Next, create the request handler and pass the required fields.

```typescript
export const requestHandler = createPulsarRequestHandler({
  getEngine, // Required
  instanceId, // Required
  unifiedStorage, // Required
  apiKey, // Required
});
```

### Handle Incoming Requests

Finally, import the `requestHandler` into your Lambda entry-point file and let it handle incoming requests.

**index.ts**

AWS Lambda does not provide a `waitUntil()` mechanism like Cloudflare Workers. Therefore, the request handler must be awaited within the handler function, and the consumer invocation should be handled asynchronously.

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

Once the Lambda function has been deployed, send an initial POST request to trigger configuration reconciliation and automatic setup.

```bash
curl -X POST https://[your-api-gateway-url]/validate_config
```

The request should return a `200 OK` response with a message indicating that the configuration has been validated and reconciled.

```json
{
  "message": "validate/reconciled"
}
```

## References

- [AWS Lambda Handler](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html)
- [API Gateway Lambda Proxy Integration](https://docs.aws.amazon.com/apigateway/latest/developerguide/set-up-lambda-proxy-integrations.html)
