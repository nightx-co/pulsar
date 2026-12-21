import { engine } from "./lib/engine";
import { shutdownListener } from "@nightx.co/pulsar";

async function start() {
    await engine.start();
}

start();


// CAUTION: GRACEFUL SHUTDOWN IN NODE.JS ON WINDOWS MACHINES MAY NOT RUN AS EXPECTED
// DUE TO HOW WINDOWS PROCESS TERMINATION, SIGNALS (SUCH AS SIGTERM / CTRL+C),
// RUNNERS, AND NPM/SCRIPT WRAPPERS INTERFERE WITH OR KILL THE PROCESS EARLY.
// THE FIX IS USING OUR BUILD SCRIPT AND STARTING THE BUILT PROCESS DIRECTLY SO NO
// NPM/RUNNER WRAPPER GETS IN THE WAY OF SHUTDOWN:
// "build": "esbuild src/index.ts --bundle --platform=node --format=esm --sourcemap --outfile=dist/index.js --packages=external",
// "dev": "npm run build && node dist/index.js",
// "start": "node dist/index.js"
// AN ALTERNATIVE IS HANDLING SHUTDOWN MANUALLY, WHICH IS ASYNCHRONOUS AND CAN GET
// MESSY OR FAIL IF NOT DONE CAREFULLY. IF YOU DO IT MANUALLY, CALL
// engine.gracefulShutdown() AND DO NOT CALL engine.shutdown().
// USING shutdownListener IS RECOMMENDED, OR CALLING engine.gracefulShutdown() IF MANUAL.

shutdownListener(engine);