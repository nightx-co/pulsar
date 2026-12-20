import type { ILogger } from "../subsys/LoggerService";

export async function withTimeout(work : Promise<unknown>, ms : number, label : string, logger : ILogger, prefix : string = "Shutdown") {
    let timer : ReturnType<typeof setTimeout> | undefined;
    
    const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
            logger.warn(`[${prefix}] : Timed out after ${ms}ms waiting for ${label}.`);
            resolve();
        }, ms);
    })

    try {
        await Promise.race([
            work.then(() => undefined, (err) => logger.error(`[${prefix}] : ${label} failed.`, err)),
            timeout
        ])
    }
    finally {
        clearTimeout(timer);
    }
}