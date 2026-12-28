import { sql } from "../lib/postgres.js";

export const purgeQueue = async () => {
    await sql`SELECT pgmq.purge_queue(${"file-zipper"})`;
}