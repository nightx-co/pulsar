import { engine } from "@/lib/engine";
import { shutdownListener } from "@nightx.co/pulsar";

async function start() {
    await engine.start();
}

start();

// avoid npx tsc if using nodejs. run directly .js from dist dir.
shutdownListener(engine);