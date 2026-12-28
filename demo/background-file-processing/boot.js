// AI GENERATED

import { spawn } from "node:child_process";
import {
    existsSync,
    readFileSync,
    statSync,
    writeFileSync,
    unlinkSync,
} from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import { emitKeypressEvents } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT_DIR = process.cwd();
const INFRA_STATE_FILE = resolve(ROOT_DIR, "packages/.infra-state.json");
const BOOT_STATE_FILE = resolve(ROOT_DIR, "packages/.boot-state.json");

const INFRA_DIR = "infrastructure";
const APP_DIRS = ["server", "pulsar", "consumer"];
const ALL_SERVICES = [INFRA_DIR, ...APP_DIRS];

const POLL_INTERVAL_MS = 500;
const READY_TIMEOUT_MS = 120_000;
const MAX_LINES_PER_SERVICE = 1000;

// Layout geometry:
// Row 1: Title + shortcuts
// Row 2: Tab bar
// Row 3: Top divider
// Rows 4 .. (rows - 2): Scrollable log container
// Row (rows - 1): Bottom divider
// Row rows: Footer / scroll position
const HEADER_ROWS = 3;
const FOOTER_ROWS = 2;

const COLORS = {
    infrastructure: "\x1b[33m", // yellow
    consumer: "\x1b[36m",       // cyan
    pulsar: "\x1b[35m",         // magenta
    server: "\x1b[32m", // green
    boot: "\x1b[34m",           // blue
};
const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const INVERSE = "\x1b[7m";

const services = new Map();
for (const name of ALL_SERVICES) {
  services.set(name, {
    name,
    status: "pending", // pending | starting | running | exited
    exitCode: null,
    proc: null,
    exited: Promise.resolve(0),
    lines: [],
    scrollOffset: 0, // 0 = pinned to bottom (live tail)
  });
}

let allBuffer = [];
let allScrollOffset = 0;

let activeTab = "all"; // "all" or a service name
let shuttingDown = false;
let renderTimer = null;
let scrollRegionActive = false;

function getActiveBufferState() {
  if (activeTab === "all") {
    return {
      lines: allBuffer,
      get offset() {
        return allScrollOffset;
      },
      set offset(val) {
        allScrollOffset = val;
      },
    };
  }
  const svc = services.get(activeTab);
  return {
    lines: svc ? svc.lines : [],
    get offset() {
      return svc ? svc.scrollOffset : 0;
    },
    set offset(val) {
      if (svc) svc.scrollOffset = val;
    },
  };
}

function getScrollBounds() {
  const rows = process.stdout.rows || 30;
  const cols = process.stdout.columns || 100;
  const topRow = HEADER_ROWS + 1;
  const bottomRow = Math.max(topRow, rows - FOOTER_ROWS);
  const viewHeight = Math.max(1, bottomRow - topRow + 1);
  return { rows, cols, topRow, bottomRow, viewHeight };
}

function clampScrollOffset(totalLines, viewHeight, offset) {
  const maxOffset = Math.max(0, totalLines - viewHeight);
  return Math.min(Math.max(0, offset), maxOffset);
}

function appendLog(source, chunk) {
  const text = chunk.toString("utf8").replace(/\r\n/g, "\n");
  const parts = text.split("\n");
  const svc = services.get(source);
  const color = COLORS[source] || "\x1b[37m";

  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (i === parts.length - 1 && line === "") continue;

    const stamped = `${DIM}${new Date().toLocaleTimeString()}${RESET} ${color}[${source}]${RESET} ${line}`;
    if (svc) {
      svc.lines.push(stamped);
      if (svc.lines.length > MAX_LINES_PER_SERVICE) {
        svc.lines.shift();
      }
      // Keep user's scrolled position anchored if they scrolled up
      if (svc.scrollOffset > 0) {
        const { viewHeight } = getScrollBounds();
        svc.scrollOffset = clampScrollOffset(svc.lines.length, viewHeight, svc.scrollOffset + 1);
      }
    }

    allBuffer.push(stamped);
    if (!process.stdout.isTTY) {
      console.log(stamped.replace(/\x1b\[[0-9;]*m/g, ""));
    }

    if (allBuffer.length > MAX_LINES_PER_SERVICE * 2) {
      allBuffer.shift();
    }
    if (allScrollOffset > 0) {
      const { viewHeight } = getScrollBounds();
      allScrollOffset = clampScrollOffset(allBuffer.length, viewHeight, allScrollOffset + 1);
    }
  }

  scheduleRender();
}

function applyScrollRegion(topRow, bottomRow) {
  if (!process.stdout.isTTY) return;
  process.stdout.write(`\x1b[${topRow};${bottomRow}r`);
  scrollRegionActive = true;
}

function resetScrollRegion() {
  if (!process.stdout.isTTY) return;
  process.stdout.write("\x1b[r");
  scrollRegionActive = false;
}

function renderChrome() {
  if (!process.stdout.isTTY) return;

  const { rows, cols, topRow, bottomRow, viewHeight } = getScrollBounds();
  const divider = "─".repeat(Math.max(10, Math.min(cols, 140)));

  const tabs = [
    { key: "0", id: "all", label: "All Logs" },
    ...ALL_SERVICES.map((name, idx) => {
      const svc = services.get(name);
      const badge =
        svc?.status === "running"
          ? "●"
          : svc?.status === "starting"
            ? "◔"
            : svc?.status === "exited"
              ? "■"
              : "○";
      return { key: String(idx + 1), id: name, label: `${badge} ${name}` };
    }),
  ];

  const tabBar = tabs
    .map((t) => {
      const text = ` [${t.key}] ${t.label} `;
      return t.id === activeTab
        ? `${BOLD}${INVERSE}${text}${RESET}`
        : `${DIM}${text}${RESET}`;
    })
    .join(" ");

  const header = `${BOLD}Background File Processing Console${RESET}  ${DIM}(1-4: tab, 0/a: all, ↑/↓/PgUp/PgDn: scroll, c: clear, Ctrl+C: quit)${RESET}`;

  const bufState = getActiveBufferState();
  const clampedOffset = clampScrollOffset(bufState.lines.length, viewHeight, bufState.offset);
  bufState.offset = clampedOffset;

  const endIdx = bufState.lines.length - clampedOffset;
  const startIdx = Math.max(0, endIdx - viewHeight);
  const visibleLines = bufState.lines.slice(startIdx, endIdx);

  const scrollIndicator =
    clampedOffset === 0
      ? "LIVE"
      : `SCROLL -${clampedOffset} (press End/b for live)`;

  const footerRow = Math.max(bottomRow + 2, rows);
  const topDividerRow = HEADER_ROWS;
  const bottomDividerRow = bottomRow + 1;

  // Temporarily open full screen to paint pinned chrome cleanly without flicker
  resetScrollRegion();

  // Row 1: Header
  process.stdout.write(`\x1b[1;1H\x1b[2K${header.slice(0, cols + 40)}`);
  // Row 2: Tabs
  process.stdout.write(`\x1b[2;1H\x1b[2K${tabBar}`);
  // Row 3: Top divider
  process.stdout.write(`\x1b[${topDividerRow};1H\x1b[2K${DIM}${divider.slice(0, cols)}${RESET}`);

  // Rows 4..bottomRow: Scrollable container lines
  for (let i = 0; i < viewHeight; i++) {
    const rowNum = topRow + i;
    const lineContent = visibleLines[i] ?? "";
    process.stdout.write(`\x1b[${rowNum};1H\x1b[2K${lineContent}`);
  }

  // Bottom divider & footer
  process.stdout.write(`\x1b[${bottomDividerRow};1H\x1b[2K${DIM}${divider.slice(0, cols)}${RESET}`);
  process.stdout.write(
    `\x1b[${footerRow};1H\x1b[2K${DIM}Tab: ${activeTab} | Lines: ${bufState.lines.length} | ${scrollIndicator}${RESET}`
  );

  // Lock scroll region to the log container
  applyScrollRegion(topRow, bottomRow);
}

function scheduleRender() {
  if (!process.stdout.isTTY) return;
  if (renderTimer) return;
  // Batch rapid log bursts (~30ms) to eliminate flicker
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderChrome();
  }, 30);
}

function scrollActiveBy(deltaLines) {
  const { viewHeight } = getScrollBounds();
  const bufState = getActiveBufferState();
  bufState.offset = clampScrollOffset(
    bufState.lines.length,
    viewHeight,
    bufState.offset + deltaLines
  );
  renderChrome();
}

function setupKeyboardControls() {
  if (!process.stdin.isTTY) return;

  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();

  process.stdin.on("keypress", (_str, key) => {
    if (!key) return;

    if (key.ctrl && key.name === "c") {
      shutdown(0);
      return;
    }

    const { viewHeight } = getScrollBounds();

    // Scrolling controls
    if (key.name === "up" || key.name === "k") {
      scrollActiveBy(1);
      return;
    }
    if (key.name === "down" || key.name === "j") {
      scrollActiveBy(-1);
      return;
    }
    if (key.name === "pageup") {
      scrollActiveBy(Math.max(1, viewHeight - 2));
      return;
    }
    if (key.name === "pagedown") {
      scrollActiveBy(-Math.max(1, viewHeight - 2));
      return;
    }
    if (key.name === "end" || key.name === "b") {
      const bufState = getActiveBufferState();
      bufState.offset = 0;
      renderChrome();
      return;
    }
    if (key.name === "home" || key.name === "g") {
      const bufState = getActiveBufferState();
      bufState.offset = clampScrollOffset(bufState.lines.length, viewHeight, Infinity);
      renderChrome();
      return;
    }

    // Tab switching
    if (key.name === "tab") {
      const order = ["all", ...ALL_SERVICES];
      const nextIdx = (order.indexOf(activeTab) + 1) % order.length;
      activeTab = order[nextIdx];
      renderChrome();
      return;
    }

    if (key.name === "c" && !key.ctrl) {
      if (activeTab === "all") {
        allBuffer = [];
        allScrollOffset = 0;
      } else {
        const svc = services.get(activeTab);
        if (svc) {
          svc.lines = [];
          svc.scrollOffset = 0;
        }
      }
      renderChrome();
      return;
    }

    if (key.name === "a" || key.sequence === "0") {
      activeTab = "all";
      renderChrome();
      return;
    }

    const num = Number(key.sequence);
    if (num >= 1 && num <= ALL_SERVICES.length) {
      activeTab = ALL_SERVICES[num - 1];
      renderChrome();
    }
  });

  process.stdout.on("resize", () => {
    resetScrollRegion();
    process.stdout.write("\x1b[2J\x1b[H");
    renderChrome();
  });
}

function spawnWorkspaceDev(pkgDir) {
  const svc = services.get(pkgDir);
  svc.status = "starting";
  scheduleRender();

  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const proc = spawn(npmCmd, ["run", "dev", "-w", `packages/${pkgDir}`], {
    cwd: ROOT_DIR,
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });

  proc.stdout?.on("data", (chunk) => appendLog(pkgDir, chunk));
  proc.stderr?.on("data", (chunk) => appendLog(pkgDir, chunk));

  const exited = new Promise((resolveExit) => {
    proc.on("exit", (code) => {
      svc.status = "exited";
      svc.exitCode = code ?? 1;
      appendLog(pkgDir, `\nProcess exited with code ${svc.exitCode}\n`);
      resolveExit(svc.exitCode);
    });
    proc.on("error", (err) => {
      svc.status = "exited";
      svc.exitCode = 1;
      appendLog(pkgDir, `\nFailed to start process: ${err.message}\n`);
      resolveExit(1);
    });
  });

  svc.proc = proc;
  svc.exited = exited;
  svc.status = "running";
  scheduleRender();
  return svc;
}

function initBootState(bootStartedAtMs) {
  try {
    if (existsSync(BOOT_STATE_FILE)) {
      unlinkSync(BOOT_STATE_FILE);
    }
  } catch {
    // Ignore if missing
  }

  writeFileSync(
    BOOT_STATE_FILE,
    JSON.stringify(
      {
        status: "starting",
        startedAt: new Date(bootStartedAtMs).toISOString(),
        readyAt: null,
      },
      null,
      2
    )
  );
}

function markBootReady() {
  let current = {};
  try {
    if (existsSync(BOOT_STATE_FILE)) {
      current = JSON.parse(readFileSync(BOOT_STATE_FILE, "utf8"));
    }
  } catch {
    // Ignore malformed file
  }

  writeFileSync(
    BOOT_STATE_FILE,
    JSON.stringify(
      {
        ...current,
        status: "ready",
        readyAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
}

function canConnectTcp(uriString, timeoutMs = 1000) {
  return new Promise((resolveConn) => {
    try {
      const parsed = new URL(uriString);
      const host = parsed.hostname;
      const port = Number(parsed.port);
      if (!host || !port) return resolveConn(false);

      const socket = createConnection({ host, port });
      const done = (ok) => {
        socket.removeAllListeners();
        socket.destroy();
        resolveConn(ok);
      };

      socket.setTimeout(timeoutMs);
      socket.once("connect", () => done(true));
      socket.once("timeout", () => done(false));
      socket.once("error", () => done(false));
    } catch {
      resolveConn(false);
    }
  });
}

async function isInfraReady(bootStartedAtMs) {
  if (!existsSync(INFRA_STATE_FILE)) return false;

  try {
    const stats = statSync(INFRA_STATE_FILE);
    if (stats.mtimeMs < bootStartedAtMs - 500) {
      return false;
    }

    const state = JSON.parse(readFileSync(INFRA_STATE_FILE, "utf8"));
    if (!state.postgresConnectionURI || !state.redisConnectionURI) {
      return false;
    }

    const [pgUp, redisUp] = await Promise.all([
      canConnectTcp(state.postgresConnectionURI),
      canConnectTcp(state.redisConnectionURI),
    ]);

    return pgUp && redisUp;
  } catch {
    return false;
  }
}

async function waitForInfra(bootStartedAtMs, infraSvc) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let infraExitedCode = null;

  infraSvc.exited.then((code) => {
    infraExitedCode = code;
  });

  while (Date.now() < deadline) {
    if (shuttingDown) return false;

    if (infraExitedCode !== null) {
      throw new Error(
        `infrastructure exited early with code ${infraExitedCode} before becoming ready.`
      );
    }

    if (await isInfraReady(bootStartedAtMs)) {
      markBootReady();
      return true;
    }

    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(
    `Timed out after ${READY_TIMEOUT_MS / 1000}s waiting for infrastructure to be ready.`
  );
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (renderTimer) {
    clearTimeout(renderTimer);
    renderTimer = null;
  }

  if (process.stdin.isTTY) {
    try {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    } catch {
      // Ignore
    }
  }

  if (scrollRegionActive) {
    resetScrollRegion();
    process.stdout.write("\x1b[2J\x1b[H");
  }

  console.log("[boot] Shutting down services...");

  for (const svc of services.values()) {
    if (svc.proc) {
      try {
        svc.proc.kill("SIGTERM");
      } catch {
        // Ignore
      }
    }
  }

  try {
    if (existsSync(BOOT_STATE_FILE)) {
      unlinkSync(BOOT_STATE_FILE);
    }
  } catch {
    // Ignore cleanup errors
  }

  const runningExits = Array.from(services.values())
    .filter((s) => s.proc)
    .map((s) => s.exited);

  await Promise.allSettled(runningExits);
  process.exit(exitCode);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function main() {
  if (process.stdout.isTTY) {
    process.stdout.write("\x1b[2J\x1b[H");
  }

  setupKeyboardControls();
  renderChrome();

  const bootStartedAtMs = Date.now();
  initBootState(bootStartedAtMs);

  appendLog("boot", `Starting ${INFRA_DIR}...\n`);
  const infraSvc = spawnWorkspaceDev(INFRA_DIR);

  appendLog("boot", "Waiting for infrastructure to be ready...\n");
  await waitForInfra(bootStartedAtMs, infraSvc);
  appendLog("boot", "Infrastructure is ready! Updated packages/.boot-state.json\n");

  appendLog("boot", `Starting dependent services: ${APP_DIRS.join(", ")}...\n`);
  for (const dir of APP_DIRS) {
    spawnWorkspaceDev(dir);
  }

  const appExits = APP_DIRS.map((dir) => services.get(dir).exited);
  await Promise.race([infraSvc.exited, ...appExits]);
  if (!shuttingDown) {
    await shutdown(1);
  }
}

main().catch(async (err) => {
  appendLog("boot", `Error: ${err.message}\n`);
  await shutdown(1);
});