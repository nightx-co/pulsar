import { engine } from "@/lib/engine";
import { shutdownListener } from "@nightx.co/pulsar";

async function start() {
    await engine.start();
}

start();

//shutdownListener(engine);