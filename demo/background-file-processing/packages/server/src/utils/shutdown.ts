import { Server } from 'node:http';
import postgres from 'postgres';

export function shutdownManager(server : Server, sql : postgres.Sql) {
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
    
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
}