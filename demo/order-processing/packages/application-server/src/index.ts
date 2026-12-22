import express from 'express';
import postgres from 'postgres';
import type { Express, Request, Response } from 'express';

import { postgresConnectionURI } from "../../infrastructure/lib/infra";
import { createDemoBatchOrders, createDemoSingleOrder, validateOrder, validateOrdersBatch } from './helper';

const sql = postgres(postgresConnectionURI, { prepare : false });

const app : Express = express();
const port = 3000;

app.use(express.json());

app.post('/template', async (req : Request, res : Response) => {
    try {
        const mode = req.query.mode === 'batch' ? 'batch' : 'single';
        const targetUrl = `http://localhost:${port}/orders/${mode}`;

        const payloadBody = mode === 'batch' ? { orders: createDemoBatchOrders() } : createDemoSingleOrder();

        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payloadBody),
        })

        const result = await response.json();

        if (!response.ok) {
            res.status(response.status).json(result);
            return;
        }

        res.status(201).json({
            message: `Demo ${mode} template dispatched to ${targetUrl}`,
            mode,
            templatePayload: payloadBody,
            queueResult: result,
        })
    }
    catch (err) {
        console.error('Failed to trigger order route from /template:', err);
        res.status(500).json({ error: 'Failed to dispatch demo template' });
    }
})

app.post('/orders/single', async (req: Request, res: Response) => {
    try {
        const validation = validateOrder(req.body);
        if (!validation.valid) {
            res.status(400).json({ error: validation.error });
            return;
        }

        const order = validation.data;

        const queued = await sql`
            SELECT pgmq.send_batch(
                queue_name => 'order_processing_queue',
                msgs => ARRAY[
                    jsonb_build_object(
                        'type', 'order_processing',
                        'job_id', gen_random_uuid(),
                        'payload', jsonb_build_object(
                            'mode', 'single',
                            'order', ${sql.json(order as unknown as postgres.JSONValue)}
                        ),
                        'created_at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                    )
                ],
                delay => 0
            ) AS msg_ids
        `;

        res.status(201).json({
            message: 'Single order job enqueued via pgmq.send_batch',
            orderId: order.orderId,
            jobCount: 1,
            msgIds: queued[0]?.msg_ids ?? [],
        })
    }
    catch (err) {
        console.error('Failed to enqueue single order job:', err);
        res.status(500).json({ error: 'Failed to enqueue single order job in PGMQ' });
    }
})

app.post('/orders/batch', async (req: Request, res: Response) => {
    try {
        const validation = validateOrdersBatch(req.body);
        if (!validation.valid) {
            res.status(400).json({ error: validation.error });
            return;
        }

        const orders = validation.data;

        const queued = await sql`
            SELECT pgmq.send_batch(
                queue_name => 'order_processing_queue',
                msgs => ARRAY(
                    SELECT jsonb_build_object(
                        'type', 'order_processing',
                        'job_id', gen_random_uuid(),
                        'payload', jsonb_build_object(
                            'mode', 'batch',
                            'index', elem.ordinality,
                            'order', elem.value
                        ),
                        'created_at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                    )
                    FROM jsonb_array_elements(${sql.json(orders as unknown as postgres.JSONValue)}) WITH ORDINALITY AS elem(value, ordinality)
                ),
                delay => 0
            ) AS msg_ids
        `;

        res.status(201).json({
            message: 'Batch order jobs enqueued via pgmq.send_batch',
            orderIds: orders.map((o) => o.orderId),
            jobCount: orders.length,
            msgIds: queued[0]?.msg_ids ?? [],
        })
    }
    catch (err) {
        console.error('Failed to enqueue batch order jobs:', err);
        res.status(500).json({ error: 'Failed to enqueue batch order jobs in PGMQ' });
    }
})

const server = app.listen(port, () => {
    console.log(`Example application server listening on port ${port}`);
})

let shuttingDown = false;

async function shutdown(signal : string) : Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, closing HTTP server and Postgres pool...`);

    server.close(async (err) => {
        if (err) console.error('Error closing HTTP server:', err);
        try {
            await sql.end({ timeout: 5 });
            console.log('Postgres connection pool closed.');
            process.exit(err ? 1 : 0);
        }
        catch (dbErr) {
            console.error('Error closing Postgres connection pool:', dbErr);
            process.exit(1);
        }
    })
}

process.on('SIGTERM', () => { void shutdown('SIGTERM'); })
process.on('SIGINT', () => { void shutdown('SIGINT'); })