import type { Worker } from '../class/main-worker';

type RuntimeName = 'bun' | 'deno' | 'node' | 'unknown';

type DenoGlobal = {
    addSignalListener(
        signal : 'SIGINT' | 'SIGTERM' | 'SIGBREAK',
        handler: () => void,
    ) : void;

    exit(code? : number): never;
}

type BunGlobal = {};

type ProcessGlobal = {
    versions? : {
        node? : string;
    };
    exit(code? : number): never;
    once(signal : 'SIGINT' | 'SIGTERM', listener: () => void) : unknown;
}

type GlobalScope = {
    Bun?: BunGlobal;
    Deno?: DenoGlobal;
    process?: ProcessGlobal;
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

function terminateProcess(code : number, runtime : RuntimeName) : never {
    const globalScope = globalThis as GlobalScope;

    if (runtime === 'deno' && globalScope.Deno) {
        globalScope.Deno.exit(code);
    }

    if (globalScope.process) {
        globalScope.process.exit(code);
    }

    throw new Error(`Unable to terminate process with exit code ${code}: no runtime exit handler available.`);
}

export function shutdownListener(worker : Worker) : void {
    const runtime = getRuntime();
    let started = false;

    const shutdown = async (reason : string) : Promise<void> => {
        if (started) {
            return;
        }

        started = true;

        worker.options?.logger?.log?.(`[Shutdown]: Received ${reason}. Shutting down...`);

        try {
            await worker.disconnect();

            worker.options?.logger?.log?.('[Shutdown]: Graceful shutdown completed. Exiting...');
            terminateProcess(0, runtime);
        }
        catch (error) {
            worker.options?.logger?.error?.('[Shutdown]: Graceful shutdown failed', error);
            terminateProcess(1, runtime);
        }
    }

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

    const nodeProcess = (globalThis as GlobalScope).process;

    nodeProcess?.once('SIGINT', () => {
        void shutdown('SIGINT');
    })

    nodeProcess?.once('SIGTERM', () => {
        void shutdown('SIGTERM');
    })
}