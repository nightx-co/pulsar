/**
 * NOTE:
 * This setup could be simplified to just two Docker containers: PostgreSQL and Redis.
 *
 * However throughout these demos we're using Testcontainers to dynamically spin up
 * temporary one-time containers for each service. Since these demos involve multiple
 * services Testcontainers makes development easier by handling container provisioning,
 * configuration, port mapping, connections and lifecycle management automatically,
 * without requiring developers to manually manage the infrastructure.
 *
 * This is purely a development/demo convenience, not a production recommendation.
 * In a real production environment, you would use properly deployed Docker containers
 * or managed services with persistent storage and production-grade credentials for
 * PostgreSQL and Redis.
 *
 * The underlying architecture remains the same: two services, two containers.
 * Testcontainers simply makes spinning them up and managing them effortless during
 * development.
*/

import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { configDotenv } from "dotenv";
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { saveInfraState } from "./lib/state.js";
import { createRequire } from "node:module";
configDotenv();

const DEBUG_LOG = true;

console.info(`[[testcontainers] : ⏳ Pulling images and starting containers...`);
const totalStart = performance.now();

try {
    const [postgresContainer, redisContainer] = await Promise.all([
        (async () => {
            const start = performance.now();
            console.info(`[[postgres] ⏳ Opening connection (supabase/postgres:17.6.1.168-ha-1)...`);

            /**
             * NOTE:
             * We're using Supabase PostgreSQL because it comes with native support for several
             * PostgreSQL extensions including pg_cron, pg_net, pgmq and other extensions.
             *
             * This makes the Pulsar setup considerably simpler as we don't need to manually
             * install, configure or manage these extensions individually.
             *
             * However keep in mind that not every PostgreSQL provider or hosted database supports
             * all of these extensions. In a real production environment extension availability
             * depends on your database provider and its PostgreSQL configuration.
             *
             * If you're using a database that doesn't support extensions such as pg_cron, pgmq,
             * or pg_net refer to our documentation for alternative setup instructions and
             * configuration options to get Pulsar running with those databases.
            */
            const container = await new PostgreSqlContainer('supabase/postgres:17.6.1.168-ha-1')
                .withName('order_processing_demo_postgres')
                .withDatabase('order_processing_demo_database')
                .withUsername('supabase_admin')
                .withPassword('app_password')
                //.withReuse()
                .withCommand([
                    'postgres',
                    '-c', 'listen_addresses=*',
                    // pg_stat_statements is not a required extention for pulsar.
                    '-c', 'shared_preload_libraries=pg_cron,pg_net,pg_stat_statements',
                    '-c', 'cron.database_name=order_processing_demo_database',
                ])
                .withExtraHosts([{ host: 'host.docker.internal', ipAddress: 'host-gateway' }])
                .withCopyFilesToContainer([
                    {
                        source: path.resolve(import.meta.dirname, './schema/schema.sql'),
                        target: '/tmp/pulsar-schema.sql',
                    },
                    {
                        source: path.resolve(import.meta.dirname, './schema/setup.sql'),
                        target: '/tmp/order-schema.sql',
                    },
                ])
                .withLogConsumer((stream) => {
                    stream.on("data", (line) => { if (DEBUG_LOG) { process.stdout.write(`[postgres:log] ${line}`) }});
                    stream.on("err", (line) => { if (DEBUG_LOG) { process.stderr.write(`[postgres:err] ${line}`) }});
                })
                .start();

            await runSqlFile(container, '/tmp/pulsar-schema.sql');
            await runSqlFile(container, '/tmp/order-schema.sql');

            const duration = ((performance.now() - start) / 1000).toFixed(2);
            console.info(`[[postgres] ✅ Connection established on ${container.getHost()}:${container.getMappedPort(5432)} in ${duration}s`);
            return container;
        })(),

        (async () => {
            const start = performance.now();
            console.info(`[[redis] ⏳ Opening connection (redis:7.2)...`);

            const container = await new RedisContainer('redis:7.2')
                .withName('order_processing_demo_redis')
                .withExtraHosts([{ host: 'host.docker.internal', ipAddress: 'host-gateway' }])
                .start();

            const duration = ((performance.now() - start) / 1000).toFixed(2);
            console.info(`[[redis]    ✅ Connection established on ${container.getHost()}:${container.getMappedPort(6379)} in ${duration}s`);
            
            return container;
        })(),
    ])

    async function runSqlFile(container : Awaited<ReturnType<PostgreSqlContainer['start']>>, filePath : string) {
        const result = await container.exec([
            'psql',
            '-U', 'supabase_admin',
            '-d', 'order_processing_demo_database',
            '-v', 'ON_ERROR_STOP=1',
            '-f', filePath,
        ]);
    
        if (result.exitCode !== 0) {
            throw new Error(`SQL initialization failed for ${filePath}:\n${result.output}`);
        }
    }

    const postgresConnectionURI = postgresContainer.getConnectionUri();
    const redisConnectionURI = redisContainer.getConnectionUrl();
    const postgresDockerHostURI = `postgres://supabase_admin:app_password@host.docker.internal:${postgresContainer.getMappedPort(5432)}/order_processing_demo_database?sslmode=disable`;
    const redisDockerHostURI = `redis://host.docker.internal:${redisContainer.getMappedPort(6379)}`;

    function getFreePort() : Promise<number> {
        return new Promise((resolve, reject) => {
            const server = net.createServer();
            server.listen(0, () => {
                const address = server.address();
                const port = typeof address === "object" && address ? address.port : 4983;
                server.close(() => resolve(port));
            })
            server.on("error", reject);
        })
    }

    //const studioPort = await getFreePort();

    const infraDir = path.resolve(import.meta.dirname ?? process.cwd());
    const rootDir = path.resolve(infraDir, "../..");

    const drizzleBinCandidates = [
        path.join(infraDir, "node_modules/drizzle-kit/bin.cjs"),
        path.join(rootDir, "node_modules/drizzle-kit/bin.cjs"),
    ];

    const drizzleBin = drizzleBinCandidates.find((p) => fs.existsSync(p));
    const studioPort = await getFreePort();

    if (!drizzleBin) {
        console.error("[studio] ❌ Could not find drizzle-kit/bin.cjs. Checked:", drizzleBinCandidates);
    }
    else {
        const studio = spawn(process.execPath, [drizzleBin, "studio", "--port", String(studioPort)], {
            cwd: infraDir,
            env: {
            ...process.env,
            DATABASE_URL: postgresConnectionURI,
            },
            stdio: "inherit",
        });

        studio.on("error", (err) => {
            console.error("[studio] ❌ Failed to start Drizzle Studio:", err.message);
        });

        studio.on("exit", (code, signal) => {
            if (code !== null && code !== 0) {
            console.error(`[studio] Drizzle Studio exited with code ${code}`);
            } else if (signal) {
            console.warn(`[studio] Drizzle Studio stopped with signal ${signal}`);
            }
        });
    }

    // spawn("npx", ["drizzle-kit", "studio", "--port", String(studioPort)], {
    //     env: {
    //         ...process.env,
    //         DATABASE_URL: postgresConnectionURI,
    //     },
    //     stdio: "inherit",
    // })

    console.info(`[studio] ✅ Drizzle Studio ready at https://local.drizzle.studio?port=${studioPort}`);

    saveInfraState({
        postgresConnectionURI,
        redisConnectionURI,
        postgresDockerHostURI,
        redisDockerHostURI,
        studioPort,
    })

    const totalDuration = ((performance.now() - totalStart) / 1000).toFixed(2);
    console.info(`[testcontainers] ✅ All services started and ready in ${totalDuration}s`);
    console.log(`-`.repeat(50));

    process.stdin.resume();
}
catch (error) {
    console.error(`[[testcontainers] ❌ Connection failed during container startup:`, error);
    process.exit(1);
}