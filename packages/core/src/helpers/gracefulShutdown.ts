import readline from 'node:readline';
import type { Pulsar } from '../service/Pulsar.service';

export function shutdownListener(engine : Pulsar): void {
    if(engine.runtime !== "PERSISTENT") {
        const errMsg = `[Shutdown] : Interactive shutdown is only supported for the PERSISTENT runtime.`;
        engine?.logger ? engine.logger.error(errMsg) : console.error(errMsg);
        return;
    }

    readline.emitKeypressEvents(process.stdin);

    if (process.stdin.isTTY) {
        process.stdin.setRawMode(true);
    }

    process.stdin.resume();

    let started = false;

    process.stdin.on('keypress', async (_str, key) => {
        if (key?.ctrl && key?.name === 'c' && !started) {
            started = true;
            await engine.gracefulShutdown().finally(() => {
                process.exit(0);
            })
        }
    })
}