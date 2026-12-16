import type { ILogger } from "../subsys/LoggerService";

export async function withTimeout(work : Promise<unknown>, ms : number, label : string, logger : ILogger) {
    let timer : ReturnType<typeof setTimeout> | undefined;
    
    const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
            logger.warn(`[TickController] : Timed out after ${ms}ms waiting for ${label}.`);
            resolve();
        }, ms);
    })

    try {
        await Promise.race([
            work.then(() => undefined, (err) => logger.error(`[TickController] : ${label} failed.`, err)),
            timeout
        ])
    }
    finally {
        clearTimeout(timer);
    }
}