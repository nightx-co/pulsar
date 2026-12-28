# Order Processing Console Guide

## 1. Start the Services

Run the boot script to start all servers:

```bash
npm run dev
```

Wait until all services finish booting.

## 2. Verify Infrastructure Health

In the **Order Processing Console**, press `1` to open the `infrastructure` tab and confirm that all services are up and running:

```text
[0] All Logs   [1] ● infrastructure   [2] ● order-consumer   [3] ● pulsar   [4] ● application-server
```

Look for the readiness and Studio output:

```text
[testcontainers] ✅ All services started and ready in 15.29s
...
Drizzle Studio is up and running on [https://local.drizzle.studio?port=53785](https://local.drizzle.studio?port=53785)
[postgres:log] ... checkpoint complete: ...
```

## 3. Switch to the Application Server Tab

Press `4` to view the `application-server` logs and confirm that the server is listening:

```text
Example application server listening on port 3000
```

## 4. Send a `POST` Request

Trigger order creation and processing with `curl`:

```bash
curl -X POST "http://localhost:3000/template?mode=single"
```

### Query Parameters

| Parameter | Value | Description |
| --- | --- | --- |
| `mode` | `single` | Create and process a single order. |
| `mode` | `batch` | Create and process batch orders. |

### Expected Response

You should receive a JSON response similar to this:

```json
{
  "message": "Demo single template dispatched to http://localhost:3000/orders/single",
  "mode": "single",
  "templatePayload": {
    "orderId": "ord_demo_001",
    "customerEmail": "demo@example.com",
    "items": [
      {
        "productId": "sku-keyboard",
        "title": "Mechanical Keyboard",
        "quantity": 1,
        "unitPrice": 89.99
      },
      {
        "productId": "sku-mouse",
        "title": "Wireless Mouse",
        "quantity": 2,
        "unitPrice": 24.5
      }
    ]
  },
  "queueResult": {
    "message": "Single order job enqueued via pgmq.send_batch",
    "orderId": "ord_demo_001",
    "jobCount": 1,
    "msgIds": "1"
  }
}
```

## 5. Inspect Orders in the Database

Check the `orders` table in the `public` schema using your PostgreSQL client (for example, `psql` on the mapped port shown in the infrastructure logs) or Drizzle Studio at the URL printed in the infrastructure logs.