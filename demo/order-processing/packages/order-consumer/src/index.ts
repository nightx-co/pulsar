import postgres from "postgres";
import { Worker } from "@nightx.co/pulsar-client/class";
import { postgresConnectionURI } from "../../infrastructure/lib/infra";
import { PULSAR_API_KEY, PULSAR_SOCKET_URL } from "./env";
import { unifiedStorage } from "./lib/storage";
import { calculateOrderTotal, normalizeUnitPrice } from "./lib/helper";
import { shutdownListener } from "@nightx.co/pulsar-client";
import type { OrderItem, OrderQueueMessage } from "./types";

const sql = postgres(postgresConnectionURI, { prepare : false });

function aggregateOrderItems(items: OrderItem[]) : OrderItem[] {
    const byProduct = new Map<string, { item: OrderItem; unitPriceCents: number }>();

    for (const item of items) {
        const unitPriceCents = Math.round(item.unitPrice * 100);
        const existing = byProduct.get(item.productId);

        if (!existing) {
            byProduct.set(item.productId, {
                item: { ...item, unitPrice: unitPriceCents / 100 },
                unitPriceCents,
            });
            continue;
        }

        if (existing.unitPriceCents !== unitPriceCents) {
            throw new Error(
                `Conflicting unitPrice for duplicate productId "${item.productId}" in order`
            );
        }

        existing.item.quantity += item.quantity;
    }

    return Array.from(byProduct.values(), (entry) => entry.item);
}

const worker = new Worker<OrderQueueMessage>('order_processing_queue',
    async (job) => {
        const { order } = job.data.payload;
        const aggregatedItems = aggregateOrderItems(order.items);
        const totalAmount = calculateOrderTotal(aggregatedItems);

        await sql.begin(async (tx) => {
            await tx`
                INSERT INTO orders (order_id, customer_email, total_amount)
                VALUES (${order.orderId}, ${order.customerEmail}, ${totalAmount})
                ON CONFLICT (order_id) DO NOTHING
            `;

            for (const item of aggregatedItems) {
                await tx`
                    INSERT INTO order_items (order_id, product_id, title, quantity, unit_price)
                    VALUES (${order.orderId}, ${item.productId}, ${item.title}, ${item.quantity}, ${item.unitPrice})
                    ON CONFLICT (order_id, product_id) DO NOTHING
                `;
            }
        })

        job.ack();
    },
    {
        storage : unifiedStorage,
        concurrency : 1,
        wsConnectionString : PULSAR_SOCKET_URL,
        apiKey : PULSAR_API_KEY,
        reconnectionDelay : 2000
    }
)

let shuttingDown = false;

const emptyWorker = {
    async disconnect() {
        await shutdown('SIGTERM');
    },
} as Worker

async function shutdown(signal : string) : Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, closing Postgres pool...`);

    try {
        await sql.end({ timeout: 5 });
        console.log('Postgres connection pool closed.');
        process.exit(0);
    }
    catch (dbErr) {
        console.error('Error closing Postgres connection pool:', dbErr);
        process.exit(1);
    }
}

shutdownListener([worker, emptyWorker]);