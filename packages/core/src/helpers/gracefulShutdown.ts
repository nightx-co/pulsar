import type { Pulsar } from '../service/Pulsar.service';

type RuntimeName = 'bun' | 'deno' | 'node' | 'unknown';

type DenoGlobal = {
    addSignalListener(
        signal: 'SIGINT' | 'SIGTERM' | 'SIGBREAK',
        handler: () => void,
    ) : void;

    exit(code?: number) : never;
}

type BunGlobal = {};

type GlobalScope = {
    Bun?: BunGlobal;
    Deno?: DenoGlobal;
    process?: {
        versions?: {
            node?: string;
        }
    }
}

function getRuntime() : RuntimeName {
    const globalScope = globalThis as GlobalScope;

    if (globalScope.Deno) {
        return 'deno';
    }

    if (globalScope.Bun) {
        return 'bun';
    }

    if (globalScope.process?.versions?.node) {
        return 'node';
    }

    return 'unknown';
}

export function shutdownListener(engine : Pulsar) : void {
    if (engine.runtime !== 'PERSISTENT') {
        const message = '[Shutdown] : Terminal shutdown is only supported for the PERSISTENT runtime.';

        if (engine?.logger) {
            engine.logger.error(message);
        }
        else {
            console.error(message);
        }

        return;
    }

    let started = false;

    const shutdown = async (reason : string) : Promise<void> => {
        if (started) {
            return;
        }

        started = true;

        engine?.logger?.log?.(`[Shutdown]: Received ${reason}. Shutting down...`);

        try {
            await engine.gracefulShutdown();

            engine?.logger?.log?.('[Shutdown]: Graceful shutdown completed. Exiting...');

            process.exitCode = 0;
            //exitProcess(0);
        }
        catch (error) {
            engine?.logger?.error?.('[Shutdown]: Graceful shutdown failed', error);
            //exitProcess(1);
            process.exitCode = 1;
        }
    }

    const runtime = getRuntime();

    if (runtime === 'deno') {
        const deno = (globalThis as GlobalScope).Deno;

        deno?.addSignalListener('SIGINT', () => {
            void shutdown('SIGINT');
        })

        deno?.addSignalListener('SIGTERM', () => {
            void shutdown('SIGTERM');
        })

        return;
    }

    process.once('SIGINT', () => {
        void shutdown('SIGINT');
    })

    process.once('SIGTERM', () => {
        void shutdown('SIGTERM');
    })
}