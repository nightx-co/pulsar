import type { Worker } from '../class/main-worker';

type RuntimeName = 'bun' | 'deno' | 'node' | 'unknown';

type DenoGlobal = {
    addSignalListener(
        signal: 'SIGINT' | 'SIGTERM' | 'SIGBREAK',
        handler: () => void,
    ): void;
    exit(code?: number): never;
}

type BunGlobal = Record<string, unknown>;

type ProcessGlobal = {
    versions?: {
        node?: string;
        bun?: string;
    };
    exit(code?: number): never;
    once(signal: 'SIGINT' | 'SIGTERM' | 'SIGBREAK', listener: () => void): unknown;
    on(signal: 'SIGINT' | 'SIGTERM' | 'SIGBREAK', listener: () => void): unknown;
}

type GlobalScope = {
    Bun?: BunGlobal;
    Deno?: DenoGlobal;
    process?: ProcessGlobal;
}

function getRuntime(): RuntimeName {
    const globalScope = globalThis as GlobalScope;

    if (globalScope.Deno) {
        return 'deno';
    }

    if (globalScope.Bun || globalScope.process?.versions?.bun) {
        return 'bun';
    }

    if (globalScope.process?.versions?.node) {
        return 'node';
    }

    return 'unknown';
}

function terminateProcess(code: number, runtime: RuntimeName): never {
    const globalScope = globalThis as GlobalScope;

    if (runtime === 'deno' && globalScope.Deno) {
        globalScope.Deno.exit(code);
    }

    if (globalScope.process) {
        globalScope.process.exit(code);
    }

    throw new Error(`Unable to terminate process with exit code ${code}: no runtime exit handler available.`);
}

/**
 * Registers OS signal listeners (`SIGINT`, `SIGTERM`, `SIGBREAK`) for graceful shutdown.
 *
 * Intended only for persistent, long-running server/daemon runtimes (such as a Node.js VPS,
 * container or long-lived worker process) rather than short lived or serverless invocations.
 * Only supports `Worker` instances `HttpWorker` is not supported.
 */
export function shutdownListener(worker: Worker | Array<Worker>): void {
    const runtime = getRuntime();
    let isShuttingDown = false;

    const log = (w : Worker, msg: string) => {
        if (w.options?.logger) {
            w.options.logger.log(msg);
        }
        else {
            console.log(msg);
        }
    }

    const logError = (w : Worker, msg: string, err?: unknown) => {
        if (w.options?.logger?.error) {
            w.options.logger.error(msg, err);
        }
        else {
            console.error(msg, err);
        }
    }

    const shutdown = async (reason: 'SIGINT' | 'SIGTERM' | 'SIGBREAK'): Promise<void> => {
        if (isShuttingDown) {
            return;
        }
        isShuttingDown = true;

        const workers = Array.isArray(worker) ? worker : [worker];

        try {
            for(const w of workers) {
                try {
                    log(w, `Received ${reason}. Starting graceful shutdown...`);
                    await w.disconnect();
                    log(w, 'Database and cache connections closed.');    
                }
                catch (error) {
                    logError(w, 'Error during graceful shutdown:', error);
                    throw error;
                }
            }

            terminateProcess(0, runtime);
        }
        catch (error) {
            terminateProcess(1, runtime);
        }
    }

    if (runtime === 'deno') {
        const deno = (globalThis as GlobalScope).Deno;

        deno?.addSignalListener('SIGINT', () => void shutdown('SIGINT'));
        deno?.addSignalListener('SIGTERM', () => void shutdown('SIGTERM'));
        
        if ((deno as { build?: { os?: string } } | undefined)?.build?.os === 'windows') {
            deno?.addSignalListener('SIGBREAK', () => void shutdown('SIGBREAK'));
        }

        return;
    }

    const nodeProcess = (globalThis as GlobalScope).process;

    nodeProcess?.on('SIGTERM', () => void shutdown('SIGTERM'));
    nodeProcess?.on('SIGINT', () => void shutdown('SIGINT'));
    nodeProcess?.on('SIGBREAK', () => void shutdown('SIGBREAK'));
}