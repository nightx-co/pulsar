import postgres from "postgres";
import { Worker } from "@nightx.co/pulsar-client/class";
import { postgresConnectionURI } from "../../infrastructure/lib/infra";
import { PULSAR_API_KEY, PULSAR_SOCKET_URL } from "./env";
import { unifiedStorage } from "./lib/storage";
import { calculateOrderTotal } from "./lib/helper";
import type { OrderQueueMessage } from "./types";

const sql = postgres(postgresConnectionURI, { prepare : false });

new Worker<OrderQueueMessage>('order_processing_queue',
    async (job) => {
        const { order } = job.data.payload;
        const totalAmount = calculateOrderTotal(order.items);

        await sql.begin(async (tx) => {
            await tx`
                INSERT INTO orders (order_id, customer_email, total_amount)
                VALUES (${order.orderId}, ${order.customerEmail}, ${totalAmount})
                ON CONFLICT (order_id) DO NOTHING
            `;

            for (const item of order.items) {
                await tx`
                    INSERT INTO order_items (order_id, product_id, title, quantity, unit_price)
                    VALUES (${order.orderId}, ${item.productId}, ${item.title}, ${item.quantity}, ${item.unitPrice})
                    ON CONFLICT (order_id, product_id) DO NOTHING
                `;
            }
        })

        await job.ack(true);
    },
    {
        removeOnFail : false,
        removeOnComplete : true,
        storage : unifiedStorage,
        concurrency : 1,
        wsConnectionString : PULSAR_SOCKET_URL,
        apiKey : PULSAR_API_KEY,
        reconnectionDelay : 2000
    }
)

let shuttingDown = false;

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

process.on('SIGTERM', () => { void shutdown('SIGTERM'); })
process.on('SIGINT', () => { void shutdown('SIGINT'); })