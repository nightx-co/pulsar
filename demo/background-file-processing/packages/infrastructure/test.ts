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
import { Network } from "testcontainers";
import { ToxiProxyContainer } from "@testcontainers/toxiproxy";
import { saveInfraState } from "./lib/state.js";
configDotenv();

const DEBUG_LOG = true;

function parseBoolEnv(value: string | undefined, fallback: boolean): boolean {
    if (value === undefined) return fallback;
    return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseIntEnv(value: string | undefined, fallback: number): number {
    if (value === undefined) return fallback;
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/*
    To check latency and jitter values more realistically, check regional round trip times at
    https://awsspeedtest.com and align the injected delays with your target deployment region.
*/

const toxicConfig = {
    enabled: parseBoolEnv(process.env.TOXIC_ENABLED ?? process.env.toxic, false),
    latencyEnabled: parseBoolEnv(process.env.TOXIC_LATENCY_ENABLED, true),
    pgLatencyMs: parseIntEnv(process.env.PG_LATENCY_MS, 300),
    pgJitterMs: parseIntEnv(process.env.PG_JITTER_MS, 150),
    redisLatencyMs: parseIntEnv(process.env.REDIS_LATENCY_MS, 360),
    redisJitterMs: parseIntEnv(process.env.REDIS_JITTER_MS, 100),
    s3LatencyMs: parseIntEnv(process.env.S3_LATENCY_MS, 360),
    s3JitterMs: parseIntEnv(process.env.S3_JITTER_MS, 100),
}

console.info(`[[testcontainers] : ⏳ Pulling images and starting containers...`);

const totalStart = performance.now();

try {
    const network = await new Network().start();
    const toxiproxy = toxicConfig.enabled ? await new ToxiProxyContainer("ghcr.io/shopify/toxiproxy:2.12.0").withNetwork(network).start() : null;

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
                .withName('background_file_processing_demo_postgres')
                .withDatabase('background_file_processing_demo_database')
                .withUsername('supabase_admin')
                .withPassword('app_password')
                //.withReuse()
                .withCommand([
                    'postgres',
                    '-c', 'listen_addresses=*',
                    // pg_stat_statements is not a required extention for pulsar.
                    '-c', 'shared_preload_libraries=pg_cron,pg_net,pg_stat_statements',
                    '-c', 'cron.database_name=background_file_processing_demo_database',
                ])
                .withNetwork(network)
                .withNetworkAliases("postgres")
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
                .withName('background_file_processing_demo_redis')
                .withNetwork(network)
                .withNetworkAliases("redis")
                .withExtraHosts([{ host: 'host.docker.internal', ipAddress: 'host-gateway' }])
                .start();

            const duration = ((performance.now() - start) / 1000).toFixed(2);
            console.info(`[[redis]    ✅ Connection established on ${container.getHost()}:${container.getMappedPort(6379)} in ${duration}s`);
            
            return container;
        })(),
    ])

    const rawPgHost = postgresContainer.getHost();
    const rawPgPort = postgresContainer.getMappedPort(5432);
    const rawRedisHost = redisContainer.getHost();
    const rawRedisPort = redisContainer.getMappedPort(6379);

    let pgEndpoint = { host: rawPgHost, port: rawPgPort };
    let redisEndpoint = { host: rawRedisHost, port: rawRedisPort };

    if (toxiproxy) {
        const pgProxy = await toxiproxy.createProxy({ name : "postgres", upstream : "postgres:5432" });
        const redisProxy = await toxiproxy.createProxy({ name : "redis", upstream : "redis:6379" });

        pgEndpoint = { host : pgProxy.host, port : pgProxy.port };
        redisEndpoint = { host : redisProxy.host, port : redisProxy.port };

        console.info(`[toxiproxy] PG Proxy listening on:    ${pgProxy.host}:${pgProxy.port}`);
        console.info(`[toxiproxy] Redis Proxy listening on: ${redisProxy.host}:${redisProxy.port}`);

        if (toxicConfig.latencyEnabled) {
            const pgToxic = await pgProxy.instance.addToxic({
                name : "pg_baseline_lag",
                type : "latency",
                stream : "downstream",
                toxicity : 1.0,
                attributes : {
                    latency : toxicConfig.pgLatencyMs,
                    jitter : toxicConfig.pgJitterMs,
                }
            })

            const redisToxic = await redisProxy.instance.addToxic({
                name : "redis_baseline_lag",
                type : "latency",
                stream : "downstream",
                toxicity : 1.0,
                attributes : {
                    latency : toxicConfig.redisLatencyMs,
                    jitter : toxicConfig.redisJitterMs,
                }
            })

            console.info("[toxiproxy] PG Toxic active : ", pgToxic.attributes);
            console.info("[toxiproxy] Redis Toxic active : ", redisToxic.attributes);
        }
        else {
            console.info("[toxiproxy] Proxy enabled with no downstream toxics.");
        }
    }
    else {
        console.info("[toxiproxy] Disabled — using direct container connection URIs.");
    }

    async function runSqlFile(container : Awaited<ReturnType<PostgreSqlContainer['start']>>, filePath : string) {
        const result = await container.exec([
            'psql',
            '-U', 'supabase_admin',
            '-d', 'background_file_processing_demo_database',
            '-v', 'ON_ERROR_STOP=1',
            '-f', filePath,
        ]);
    
        if (result.exitCode !== 0) {
            throw new Error(`SQL initialization failed for ${filePath}:\n${result.output}`);
        }
    }

    const postgresConnectionURI = `postgresql://${postgresContainer.getUsername()}:${postgresContainer.getPassword()}@${pgEndpoint.host}:${pgEndpoint.port}/${postgresContainer.getDatabase()}`;
    const redisConnectionURI = `redis://${redisEndpoint.host}:${redisEndpoint.port}`;

    const postgresDockerHostURI = `postgres://${postgresContainer.getUsername()}:${postgresContainer.getPassword()}@host.docker.internal:${pgEndpoint.port}/${postgresContainer.getDatabase()}?sslmode=disable`;
    const redisDockerHostURI = `redis://host.docker.internal:${redisEndpoint.port}`;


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

    const infraDir = path.resolve(import.meta.dirname ?? process.cwd());
    const rootDir = path.resolve(infraDir, "../..");

    const drizzleBinCandidates = [
        path.join(infraDir, "node_modules/drizzle-kit/bin.cjs"),
        path.join(rootDir, "node_modules/drizzle-kit/bin.cjs"),
    ]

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
        })

        studio.on("error", (err) => {
            console.error("[studio] ❌ Failed to start Drizzle Studio:", err.message);
        })

        studio.on("exit", (code, signal) => {
            if (code !== null && code !== 0) {
                console.error(`[studio] Drizzle Studio exited with code ${code}`);
            }
            else if (signal) {
                console.warn(`[studio] Drizzle Studio stopped with signal ${signal}`);
            }
        })
    }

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