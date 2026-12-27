# Pulsar Demos

This directory contains runnable example applications demonstrating how to use Pulsar. Each demo may use Pulsar in a different configuration or runtime to help you understand more about how to use it.

**Note:** Check the `README.md` and `DOCS.MD` inside each individual demo directory for more information on what they are and how they work.

---

## Available Demos

- `order-processing/` — A demo simulating a decoupled order processing workflow.
- `background-file-processing/` — A demo simulating an asynchronous file processing workflow.

*(More demos and updates may be added over time.)*

---

## Repository Structure

Each demo follows a lightweight monorepo style layout

```text
demo/
├── background-file-processing/
│   ├── DOCS.MD
│   ├── README.md
│   └── packages/
│       ├── infrastructure/
│       └── pulsar/
├── order-processing/
│   ├── boot.js
│   ├── DOCS.MD
│   ├── README.md
│   └── packages/
│       ├── application-server/   # Handles incoming requests/events
│       ├── infrastructure/
│       ├── order-consumer/       # Processes queued jobs
│       └── pulsar/
└── README.md
```

Common folders and their responsibilities:

- `infrastructure`: Local Postgres, Redis and Toxiproxy setup
- `pulsar`: Pulsar engine, queue definitions and storage config

---

This monorepo structure is purely for convenience and isolation within the demo environment it is not a requirement of Pulsar itself. You can integrate Pulsar into a standalone service, a single repo or any architecture you prefer.

### The `infrastructure` Package

Every demo includes a consistent `infrastructure/` package responsible for bootstrapping local dependencies. The only part that typically differs between demos is `schema/setup.sql` which defines the database schema tailored to that specific demo's domain.

To keep setup simple and avoid port conflicts or manual Docker image management, the infrastructure uses **[Testcontainers](https://testcontainers.com/)** to automatically spin up isolated PostgreSQL and Redis instances with minimal configuration.

---

## Simulating Network Conditions with Toxiproxy

The `infrastructure` package also integrates **[Toxiproxy](https://github.com/shopify/toxiproxy)** to help you test how Pulsar behaves under realistic, production like network conditions such as latency spikes, jitter or cross region delays.

When enabled Postgres and Redis connections are routed through Toxiproxy instead of exposing their raw container URIs and ports directly. This allows you to observe how Pulsar handles slow responses, retries and job delivery under stress.

### Configuration (`infrastructure/.env`)

You can toggle Toxiproxy and tune the simulated latency per database using the following environment variables in each demo's `infrastructure/.env` file:

```env
# Enable or disable routing Postgres and Redis through Toxiproxy
TOXIC_ENABLED=false

# Enable or disable latency injection on proxied connections
TOXIC_LATENCY_ENABLED=true

# PostgreSQL latency and jitter (in milliseconds)
PG_LATENCY_MS=300
PG_JITTER_MS=150

# Redis latency and jitter (in milliseconds)
REDIS_LATENCY_MS=360
REDIS_JITTER_MS=100
```