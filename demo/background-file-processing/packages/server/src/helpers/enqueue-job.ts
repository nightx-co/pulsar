import { sql } from "../lib/postgres.js";

export const enqueueJob = async (bucketKey : string, meta : { name : string, key : string, prefix : string }) => {
    const [row] = await sql`
        SELECT pgmq.send(
            queue_name => 'file-zipper',
            msg => ${sql.json({ bucketKey, ...meta })}
        ) AS msg_id
    `;

    return row?.msg_id;
}