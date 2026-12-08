"use client";
/* eslint-disable */
import React, { useEffect, useRef, useState } from "react";

/* =====================================================================
   PULSAR · ENGINE PLAYGROUND  (single file, React + Tailwind only)
   Everything is simulated in-browser. Time is "demo time": tick stages are
   slowed by SCALE so you can actually watch them.
   ===================================================================== */

// ---------- types ----------
type Runtime = "PERSISTENT" | "SERVERLESS_VM" | "V8_ISOLATE";
type Pooler = "interval-driven-pooler" | "event-driven-pooler";
type Profile = "realtime" | "fast" | "balanced" | "relaxed" | "background" | "custom";
type Trigger = "WEBHOOK" | "POSTGRES_NOTIFY" | "POLLING";
type Tab = "flow" | "storage" | "engine" | "queues" | "pg" | "redis" | "telemetry";
type Pt = [number, number];

type Msg = { id: number; vt: number; reads: number; payload: string; enq: number };
type Arch = { id: number; payload: string; at: number; result: "done" | "failed"; reads: number };
type Slot = { id: string; ids: number[]; idx: number; jobEnd: number; dead: boolean; deadAt: number };
type Plan = { req: number; workers: number; jobs: number; pulled: number[]; steps: string[] };
type TickRec = { id: number; at: number; cost: number; req: number; workers: number; jobs: number; pulled: number; outcome: string };
type QCfg = {
  name: string; pooler: Pooler; profile: Profile; customMs: number;
  concurrency: number; n: number; maxJobsPerTick: number; cycleTickLimit: number;
  consumerType: "http" | "socket"; online: boolean; procMs: number; failPct: number; maxRetries: number;
  removeOnComplete: boolean; removeOnFail: boolean; autoRate: number;
};
type Q = {
  cfg: QCfg; msgs: Msg[]; arch: Arch[]; nextId: number;
  stage: number; stageEnd: number; plan: Plan | null; tickId: number; tickStart: number; tickCost: number;
  ticksRun: number; ticksTotal: number; exhausted: boolean; nextAt: number; wake: boolean; sigDuringTick: boolean;
  fires: number; coalesced: number; sigUntil: number; sweepAt: number;
  slots: Slot[]; done: number; failed: number; retries: number; waitSum: number; waitN: number; autoAcc: number;
  hist: TickRec[]; lastSteps: string[];
};
type EngCfg = {
  runtime: Runtime; instanceId: string; timeoutSec: number; selfRestartSec: number; cycleTickLimit: number;
  tickConcurrency: "sequential" | "parallel"; maxGlobalConcurrency: number; globalMaxJobsPerTick: number;
  trigger: Trigger; poolingIntervalMS: number; healthCheckSec: number;
};
type Eng = {
  cfg: EngCfg; running: boolean; status: "running" | "handoff" | "restarting" | "stopped";
  invocation: number; runStart: number; ticksRun: number; restartAt: number; handoffs: number;
  nextPoll: number; nextHealth: number; rr: number; reason: string;
};
type Pkt = { id: number; path: Pt[]; born: number; dur: number; color: string; label?: string };
type LogRec = { t: number; lvl: "info" | "ok" | "warn" | "err" | "tick"; msg: string; q?: string };
type Sim = {
  now: number; playing: boolean; speed: number; eng: Eng; queues: Q[]; redis: boolean;
  hot: Map<string, { v: string; t: number }>;
  poll: { id: number; q: string; at: number; done: boolean }[];
  sigs: { q: string; at: number }[]; pkts: Pkt[]; log: LogRec[];
  pid: number; tickSeq: number; opTimes: number[]; doneTimes: number[]; hotOps: number;
};

// ---------- constants ----------
const SCALE = 14;          // visual slow-down of tick stages
const VT = 20000;          // pgmq visibility timeout (demo ms)
const LEASE = 10000;       // lease of an abandoned worker slot (demo ms)
const STAGES = ["Evaluate", "Size batch", "Pull PGMQ", "Dispatch", "Update state", "Decide"];
const PROFILE_MS: Record<Profile, number> = { realtime: 150, fast: 400, balanced: 1000, relaxed: 2500, background: 6000, custom: 1000 };
const TRIG_MS: Record<Trigger, number> = { WEBHOOK: 15, POSTGRES_NOTIFY: 4, POLLING: 0 };
const TRIG_LABEL: Record<Trigger, string> = { WEBHOOK: "webhook", POSTGRES_NOTIFY: "pg_notify", POLLING: "polling" };
const RT: Record<Runtime, { targets: string; selfURL: string; rec: string; restarts: string }> = {
  PERSISTENT: { targets: "EC2, VPS, Kubernetes pods, Node.js & Deno daemons", selfURL: "not needed", rec: "100–200 (or omit)", restarts: "never — tick loop stays warm, counters just roll over" },
  SERVERLESS_VM: { targets: "AWS Lambda, GCP Cloud Run, Docker FaaS", selfURL: "required", rec: "10 (max 20)", restarts: "every run — stops at host timeout or tick limit, then self-invokes" },
  V8_ISOLATE: { targets: "Cloudflare Workers, Supabase Edge Functions, Deno Deploy", selfURL: "required", rec: "10 (max 20)", restarts: "after a short pause so the platform can recycle the isolate" },
};
const ROW_H = 130, TOP = 64;
const COL = { send: "#a3a3a3", pull: "#38bdf8", sig: "#facc15", disp: "#f59e0b", ack: "#22c55e", nack: "#ef4444", state: "#a78bfa" };

// ---------- helpers ----------
const cx = (...a: (string | false | undefined | null)[]) => a.filter(Boolean).join(" ");
const fmtS = (ms: number) => (ms / 1000).toFixed(1) + "s";
const K = (S: Sim, s: string) => `pulsar:${S.eng.cfg.instanceId}:${s}`;
const vis = (S: Sim, q: Q) => q.msgs.filter((m) => m.vt <= S.now);
const isEdp = (q: Q) => q.cfg.pooler === "event-driven-pooler";
const intervalMs = (q: Q) => (q.cfg.profile === "custom" ? q.cfg.customMs : PROFILE_MS[q.cfg.profile]);
const jobMs = (q: Q) => q.cfg.procMs * (0.5 + Math.random());
const slotsInUse = (S: Sim) => { let c = 0; S.hot.forEach((_, k) => { if (k.includes(":slot:")) c++; }); return c; };
const base = (S: Sim, q: Q, k: number) => {
  const L = S.redis ? 1 : 8;
  return [0, 3 + L, 2, 14, q.cfg.consumerType === "socket" ? 4 : 14, 3 * L, 1][k];
};

function lg(S: Sim, lvl: LogRec["lvl"], msg: string, q?: string) {
  S.log.unshift({ t: S.now, lvl, msg, q });
  if (S.log.length > 300) S.log.length = 300;
}
function hset(S: Sim, key: string, v: string) { S.hot.set(K(S, key), { v, t: S.now }); S.opTimes.push(S.now); S.hotOps++; }
function hdel(S: Sim, key: string) { S.hot.delete(K(S, key)); S.opTimes.push(S.now); S.hotOps++; }
function hop(S: Sim) { S.opTimes.push(S.now); S.hotOps++; }
function pkt(S: Sim, path: Pt[], dur: number, color: string, label?: string, delay = 0) {
  if (S.pkts.length > 160) return;
  S.pkts.push({ id: ++S.pid, path, born: S.now + delay, dur, color, label });
}
function route(S: Sim, q: Q, kind: string): Pt[] {
  const n = S.queues.length, qi = Math.max(0, S.queues.indexOf(q)), y = TOP + qi * ROW_H;
  const engB = TOP + n * ROW_H - 22, pm = TOP + (n * ROW_H - 30) / 2;
  switch (kind) {
    case "send": return [[120, pm], [200, y + 28]];
    case "pull": return [[370, y + 28], [490, y + 28]];
    case "sig": return [[370, y + 64], [490, y + 64]];
    case "disp": return [[700, y + 42], [790, y + 42]];
    case "ack": return [[885, y + 84], [885, y + 108], [285, y + 108], [285, y + 84]];
    default: return [[595, engB], [595, engB + 14]];
  }
}
function along(path: Pt[], t: number): Pt {
  const L: number[] = []; let total = 0;
  for (let i = 1; i < path.length; i++) { const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]); L.push(d); total += d; }
  let d = t * total;
  for (let i = 0; i < L.length; i++) {
    if (d <= L[i]) { const f = L[i] ? d / L[i] : 0; return [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f]; }
    d -= L[i];
  }
  return path[path.length - 1];
}

// ---------- sim: construction ----------
const dq = (name: string, o: Partial<QCfg> = {}): QCfg => ({
  name, pooler: "interval-driven-pooler", profile: "balanced", customMs: 1000, concurrency: 2, n: 5,
  maxJobsPerTick: 50, cycleTickLimit: 10, consumerType: "http", online: true, procMs: 500, failPct: 8,
  maxRetries: 3, removeOnComplete: true, removeOnFail: false, autoRate: 0, ...o,
});
function mkQ(cfg: QCfg, now: number): Q {
  return {
    cfg, msgs: [], arch: [], nextId: 1, stage: 0, stageEnd: 0, plan: null, tickId: 0, tickStart: 0, tickCost: 0,
    ticksRun: 0, ticksTotal: 0, exhausted: false, nextAt: now + 300, wake: false, sigDuringTick: false,
    fires: 0, coalesced: 0, sigUntil: 0, sweepAt: now + 2000, slots: [], done: 0, failed: 0, retries: 0,
    waitSum: 0, waitN: 0, autoAcc: 0, hist: [], lastSteps: [],
  };
}
function createSim(): Sim {
  const S: Sim = {
    now: 0, playing: true, speed: 1, redis: false, hot: new Map(), poll: [], sigs: [], pkts: [], log: [],
    pid: 0, tickSeq: 0, opTimes: [], doneTimes: [], hotOps: 0, queues: [],
    eng: {
      cfg: {
        runtime: "PERSISTENT", instanceId: "demo-instance", timeoutSec: 30, selfRestartSec: 3, cycleTickLimit: 10,
        tickConcurrency: "sequential", maxGlobalConcurrency: 8, globalMaxJobsPerTick: 100000,
        trigger: "POSTGRES_NOTIFY", poolingIntervalMS: 500, healthCheckSec: 15,
      },
      running: true, status: "running", invocation: 0, runStart: 0, ticksRun: 0, restartAt: 0, handoffs: 0,
      nextPoll: 0, nextHealth: 15000, rr: 0, reason: "",
    },
  };
  S.queues.push(mkQ(dq("scrape", { pooler: "event-driven-pooler", concurrency: 4, n: 5, autoRate: 1.5 }), 0));
  S.queues.push(mkQ(dq("scan", { profile: "balanced", concurrency: 2, n: 5, autoRate: 1 }), 0));
  S.queues.push(mkQ(dq("embed", { profile: "relaxed", concurrency: 3, n: 10 }), 0));
  S.queues[1].msgs.push(...Array.from({ length: 6 }, (_, i) => ({ id: S.queues[1].nextId++, vt: 0, reads: 0, payload: `{"task":"scan","n":${i + 1}}`, enq: 0 })));
  S.queues[2].msgs.push(...Array.from({ length: 12 }, (_, i) => ({ id: S.queues[2].nextId++, vt: 0, reads: 0, payload: `{"task":"embed","n":${i + 1}}`, enq: 0 })));
  newInvocation(S, "engine started");
  return S;
}

// ---------- sim: engine lifecycle ----------
function newInvocation(S: Sim, why: string) {
  const e = S.eng;
  e.invocation++; e.runStart = S.now; e.ticksRun = 0; e.status = "running"; e.running = true;
  e.nextPoll = S.now + e.cfg.poolingIntervalMS; e.nextHealth = S.now + e.cfg.healthCheckSec * 1000;
  hset(S, "lock:engine", `inv-${e.invocation}`);
  S.queues.forEach((q) => { q.ticksRun = 0; q.exhausted = false; q.nextAt = S.now + 150; q.stage = 0; q.plan = null; if (isEdp(q) && vis(S, q).length) q.wake = true; });
  lg(S, "ok", `invocation #${e.invocation} started (${e.cfg.runtime}) — ${why}`);
}
function abortTicks(S: Sim) {
  S.queues.forEach((q) => { if (q.stage > 0) { q.stage = 0; q.plan = null; hdel(S, `lock:queue:${q.cfg.name}`); } });
}
function stopEngine(S: Sim) {
  abortTicks(S); hdel(S, "lock:engine"); S.eng.running = false; S.eng.status = "stopped";
  lg(S, "warn", "engine stopped — consumers keep processing what they already hold");
}
function setRuntime(S: Sim, r: Runtime) {
  S.eng.cfg.runtime = r;
  if (S.eng.running) { abortTicks(S); newInvocation(S, `runtime switched to ${r}`); }
}
function beginHandoff(S: Sim, reason: string) {
  const e = S.eng;
  if (e.status !== "running") return;
  e.status = "handoff"; e.reason = reason;
  lg(S, "warn", `handoff: ${reason} — finishing in-flight ticks, no new ticks`);
}
function forceCycleEnd(S: Sim) {
  const e = S.eng;
  if (e.cfg.runtime === "PERSISTENT") {
    e.ticksRun = 0; S.queues.forEach((q) => { q.ticksRun = 0; q.exhausted = false; });
    lg(S, "info", "manual cycle rollover (persistent: no restart)");
  } else beginHandoff(S, "manual handoff");
}
function afterLimits(S: Sim, q: Q) {
  const e = S.eng, c = e.cfg, pers = c.runtime === "PERSISTENT";
  const qHit = q.ticksRun >= q.cfg.cycleTickLimit || (c.tickConcurrency === "parallel" && q.ticksRun >= c.cycleTickLimit);
  const engHit = c.tickConcurrency === "sequential" && e.ticksRun >= c.cycleTickLimit;
  if (pers) {
    if (qHit) { q.ticksRun = 0; lg(S, "info", "cycleTickLimit reached → cycle rolled over (persistent never restarts)", q.cfg.name); }
    if (engHit) { e.ticksRun = 0; lg(S, "info", "engine cycleTickLimit reached → shared counter reset"); }
    return;
  }
  if (qHit) { q.exhausted = true; lg(S, "info", "queue tick limit reached — rests until the next invocation", q.cfg.name); }
  if (engHit) { beginHandoff(S, "engine cycleTickLimit reached"); return; }
  if (S.queues.every((x) => x.exhausted)) beginHandoff(S, "every queue hit its tick limit");
}

// ---------- sim: producers, triggers ----------
function deliverSignal(S: Sim, q: Q) {
  q.fires++;
  if (q.wake || q.stage > 0) { q.coalesced++; if (q.stage > 0) q.sigDuringTick = true; return; }
  q.wake = true;
}
function fireTrigger(S: Sim, q: Q) {
  const t = S.eng.cfg.trigger;
  if (t === "POLLING") { S.poll.push({ id: ++S.pid, q: q.cfg.name, at: S.now, done: false }); return; }
  const dur = Math.max(80, TRIG_MS[t] * SCALE);
  S.sigs.push({ q: q.cfg.name, at: S.now + dur });
  if (S.now >= q.sigUntil) { q.sigUntil = S.now + dur; pkt(S, route(S, q, "sig"), dur, COL.sig, TRIG_LABEL[t]); }
}
function send(S: Sim, q: Q, count: number, payload?: string) {
  for (let i = 0; i < count; i++) {
    const id = q.nextId++;
    q.msgs.push({ id, vt: S.now, reads: 0, payload: payload ?? `{"task":"${q.cfg.name}","n":${id}}`, enq: S.now });
  }
  pkt(S, route(S, q, "send"), 450, COL.send, count > 1 ? String(count) : undefined);
  if (isEdp(q)) fireTrigger(S, q);
}
function addQueue(S: Sim, name: string, o: Partial<QCfg> = {}): string {
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(name)) return "use lowercase letters, digits, underscore (start with a letter)";
  if (S.queues.some((q) => q.cfg.name === name)) return "queue already exists";
  S.queues.push(mkQ(dq(name, o), S.now));
  lg(S, "ok", `pgmq.create('${name}') and registered in engine (${o.pooler ?? "interval-driven-pooler"})`, name);
  return "";
}
function removeQueue(S: Sim, q: Q) {
  const name = q.cfg.name;
  S.queues = S.queues.filter((x) => x !== q);
  Array.from(S.hot.keys()).forEach((k) => { if (k.includes(`:slot:${name}:`) || k.endsWith(`:lock:queue:${name}`) || k.endsWith(`:tick:${name}`)) S.hot.delete(k); });
  lg(S, "warn", `pgmq.drop_queue('${name}')`);
}

// ---------- sim: tick state machine ----------
function startTick(S: Sim, q: Q) {
  q.tickId = ++S.tickSeq; q.tickStart = S.now; q.tickCost = 0; q.wake = false; q.sigDuringTick = false;
  q.plan = { req: 0, workers: 0, jobs: 0, pulled: [], steps: [] };
  q.stage = 1; q.stageEnd = S.now + base(S, q, 1) * SCALE;
  hset(S, `lock:queue:${q.cfg.name}`, String(q.tickId));
}
function finishStage(S: Sim, q: Q) {
  const e = S.eng, c = q.cfg, p = q.plan!, k = q.stage;
  q.tickCost += base(S, q, k);

  if (k === 1) {
    hop(S);
    const pers = e.cfg.runtime === "PERSISTENT";
    const rem = pers ? null : e.cfg.timeoutSec * 1000 - (S.now - e.runStart);
    let lock = "";
    if (!S.hot.has(K(S, "lock:engine"))) { hset(S, "lock:engine", `inv-${e.invocation}`); lg(S, "warn", "engine lock missing in hot state → re-acquired", c.name); lock = " · lock re-acquired"; }
    const cyc = e.cfg.tickConcurrency === "sequential" ? `cycle ${e.ticksRun + 1}/${e.cfg.cycleTickLimit}` : `engine cap ${e.cfg.cycleTickLimit}/queue`;
    p.steps[0] = `queue tick ${q.ticksRun + 1}/${c.cycleTickLimit} · ${cyc} · host clock ${rem === null ? "∞ (persistent)" : fmtS(Math.max(0, rem)) + " left"}${lock}`;
  }
  if (k === 2) {
    hop(S);
    const req = c.concurrency * c.n, busy = q.slots.length, freeQ = Math.max(0, c.concurrency - busy);
    const parts = [`request ${c.concurrency}×${c.n}=${req}`];
    let w = freeQ;
    if (busy) parts.push(`${busy} worker(s) busy → ${freeQ} free`);
    const wCap = Math.max(1, Math.floor(c.maxJobsPerTick / c.n));
    if (w > wCap) { w = wCap; parts.push(`maxJobsPerTick ${c.maxJobsPerTick} → workers scaled to ${w}`); }
    const freeG = e.cfg.maxGlobalConcurrency - slotsInUse(S);
    if (w > freeG) { w = Math.max(0, freeG); parts.push(`global slots free ${Math.max(0, freeG)}/${e.cfg.maxGlobalConcurrency} → workers ${w}`); }
    let jobs = Math.min(w * c.n, e.cfg.globalMaxJobsPerTick);
    if (jobs < w * c.n) w = Math.ceil(jobs / c.n);
    if (!c.online) { w = 0; jobs = 0; parts.push("consumer offline → nothing to dispatch"); }
    p.req = req; p.workers = w; p.jobs = jobs;
    p.steps[1] = `${parts.join(" · ")} → pull up to ${jobs}`;
  }
  if (k === 3) {
    let pulled: Msg[] = [];
    if (p.jobs > 0) {
      pulled = vis(S, q).sort((a, b) => a.id - b.id).slice(0, p.jobs);
      pulled.forEach((m) => { if (m.reads === 0) { q.waitSum += S.now - m.enq; q.waitN++; } m.vt = S.now + VT; m.reads++; });
    }
    p.pulled = pulled.map((m) => m.id);
    p.workers = Math.ceil(pulled.length / c.n);
    const ids = p.pulled.slice(0, 6).join(", ") + (p.pulled.length > 6 ? "…" : "");
    p.steps[2] = `pgmq.read('${c.name}', vt=${VT / 1000}s, qty=${p.jobs}) → ${pulled.length} claimed${pulled.length ? ` [${ids}]` : " (empty poll)"}`;
    if (pulled.length) pkt(S, route(S, q, "pull"), 400, COL.pull, String(pulled.length));
  }
  if (k === 4) {
    const chunks: number[][] = [];
    for (let i = 0; i < p.pulled.length; i += c.n) chunks.push(p.pulled.slice(i, i + c.n));
    chunks.forEach((ch, i) => {
      const slot: Slot = { id: `w${++S.pid}`, ids: ch, idx: 0, jobEnd: S.now + jobMs(q), dead: false, deadAt: 0 };
      q.slots.push(slot);
      hset(S, `slot:${c.name}:${slot.id}`, JSON.stringify({ jobs: ch.length, since: Math.round(S.now) }));
      pkt(S, route(S, q, "disp"), 380, COL.disp, `${ch.length}`, i * 90);
    });
    p.steps[3] = chunks.length
      ? `${chunks.length} batch(es) of ≤${c.n} → ${c.consumerType === "http" ? "HTTP POST to consumer endpoint" : "WebSocket frame to connected worker"}; worker slot(s) registered`
      : "nothing to dispatch";
  }
  if (k === 5) {
    hset(S, `tick:${c.name}`, JSON.stringify({ ticks: q.ticksRun + 1, lastAt: Math.round(S.now), pulled: p.pulled.length }));
    hset(S, `lock:queue:${c.name}`, String(q.tickId)); hop(S);
    p.steps[4] = `3 hot-state ops via ${S.redis ? "Redis (~1 ms each)" : "unlogged PostgreSQL table (~8 ms each)"}: slots, lock, counters`;
    pkt(S, route(S, q, "state"), 300, COL.state);
  }
  if (k === 6) {
    q.ticksRun++; q.ticksTotal++; e.ticksRun++;
    afterLimits(S, q);
    hdel(S, `lock:queue:${c.name}`);
    const live = e.running && e.status === "running";
    let out = "";
    if (q.exhausted) out = "cycleTickLimit reached — queue rests until the next invocation";
    else if (!live) out = "handoff in progress — no further ticks this run";
    else if (isEdp(q)) {
      const v = vis(S, q).length;
      if (v > 0 && (p.pulled.length > 0 || q.sigDuringTick)) { q.wake = true; out = `${v} job(s) still visible → tick again immediately`; }
      else out = "drained → go quiet until the next trigger";
    } else { q.nextAt = S.now + intervalMs(q); out = `${p.pulled.length ? "" : "empty poll · "}next tick in ${fmtS(intervalMs(q))} (${c.profile})`; }
    if (!live && !isEdp(q)) q.nextAt = S.now + intervalMs(q);
    q.sigDuringTick = false;
    p.steps[5] = out;
    q.hist.unshift({ id: q.tickId, at: q.tickStart, cost: q.tickCost, req: p.req, workers: p.workers, jobs: p.jobs, pulled: p.pulled.length, outcome: out });
    if (q.hist.length > 25) q.hist.length = 25;
    q.lastSteps = [...p.steps];
    lg(S, "tick", `tick #${q.tickId}: pulled ${p.pulled.length}, workers ${p.workers}, cost ${q.tickCost} ms`, c.name);
    q.stage = 0; q.plan = null;
    return;
  }
  q.stage = k + 1; q.stageEnd = S.now + base(S, q, k + 1) * SCALE;
}

// ---------- sim: consumers ----------
function processSlots(S: Sim, q: Q) {
  const c = q.cfg;
  for (const s of q.slots.slice()) {
    if (s.dead) {
      if (S.now >= s.deadAt + LEASE) {
        q.slots = q.slots.filter((x) => x !== s); hdel(S, `slot:${c.name}:${s.id}`);
        lg(S, "warn", "abandoned slot lease expired — its claimed jobs reappear when vt expires", c.name);
      }
      continue;
    }
    if (S.now < s.jobEnd) continue;
    const id = s.ids[s.idx];
    const m = q.msgs.find((x) => x.id === id);
    if (m) {
      const fail = Math.random() * 100 < c.failPct;
      if (!fail) {
        q.msgs = q.msgs.filter((x) => x !== m);
        if (!c.removeOnComplete) q.arch.push({ id: m.id, payload: m.payload, at: S.now, result: "done", reads: m.reads });
        q.done++; S.doneTimes.push(S.now);
        pkt(S, route(S, q, "ack"), 800, COL.ack, "ack");
      } else if (m.reads >= c.maxRetries) {
        q.msgs = q.msgs.filter((x) => x !== m);
        if (!c.removeOnFail) q.arch.push({ id: m.id, payload: m.payload, at: S.now, result: "failed", reads: m.reads });
        q.failed++;
        pkt(S, route(S, q, "ack"), 800, COL.nack, "fail");
        lg(S, "err", `job ${m.id} failed after ${m.reads} attempts`, c.name);
      } else {
        m.vt = S.now; q.retries++;
        pkt(S, route(S, q, "ack"), 800, COL.nack, "nack");
        if (isEdp(q)) q.wake = true;
      }
    }
    s.idx++;
    if (s.idx >= s.ids.length) {
      q.slots = q.slots.filter((x) => x !== s); hdel(S, `slot:${c.name}:${s.id}`);
      if (isEdp(q) && vis(S, q).length) q.wake = true;
    } else s.jobEnd = S.now + jobMs(q);
  }
}

// ---------- sim: main step ----------
function step(S: Sim, dt: number) {
  S.now += dt;
  const now = S.now, e = S.eng;
  S.pkts = S.pkts.filter((p) => now < p.born + p.dur + 50);
  S.opTimes = S.opTimes.filter((t) => now - t < 5000);
  S.doneTimes = S.doneTimes.filter((t) => now - t < 5000);

  for (const q of S.queues) {
    if (q.cfg.autoRate > 0) {
      q.autoAcc += (q.cfg.autoRate * dt) / 1000;
      const k = Math.floor(q.autoAcc);
      if (k > 0) { q.autoAcc -= k; for (let i = 0; i < k; i++) send(S, q, 1); }
    }
  }
  S.sigs = S.sigs.filter((s) => {
    if (now >= s.at) { const q = S.queues.find((x) => x.cfg.name === s.q); if (q) deliverSignal(S, q); return false; }
    return true;
  });
  for (const q of S.queues) processSlots(S, q);

  if (e.status === "stopped" || S.queues.length === 0) return;
  if (e.status === "restarting") { if (now >= e.restartAt) newInvocation(S, "self-invoked via " + "pg_net"); return; }
  if (e.status === "handoff") {
    for (const q of S.queues) if (q.stage > 0 && now >= q.stageEnd) finishStage(S, q);
    if (S.queues.every((q) => q.stage === 0)) {
      e.status = "restarting"; e.restartAt = now + e.cfg.selfRestartSec * 1000; e.handoffs++;
      lg(S, "info", `${e.cfg.runtime === "V8_ISOLATE" ? "pausing so the platform can recycle the isolate; " : ""}self-invocation in ${e.cfg.selfRestartSec}s (POST selfURL)`);
    }
    return;
  }

  // running
  if (e.cfg.runtime !== "PERSISTENT") {
    const rem = e.cfg.timeoutSec * 1000 - (now - e.runStart);
    if (rem <= 2500) { beginHandoff(S, "host clock almost out — stop before the platform kills the function"); return; }
  }
  if (now >= e.nextHealth) {
    e.nextHealth = now + e.cfg.healthCheckSec * 1000;
    if (!S.hot.has(K(S, "lock:engine"))) hset(S, "lock:engine", `inv-${e.invocation}`);
    lg(S, "ok", `health check ok · worker slots ${slotsInUse(S)}/${e.cfg.maxGlobalConcurrency}`);
  }
  if (e.cfg.trigger === "POLLING" && now >= e.nextPoll) {
    e.nextPoll = now + e.cfg.poolingIntervalMS;
    const rows = S.poll.filter((r) => !r.done);
    const seen = new Set<string>();
    rows.forEach((r) => {
      r.done = true;
      const q = S.queues.find((x) => x.cfg.name === r.q);
      if (q) { deliverSignal(S, q); if (!seen.has(r.q)) { seen.add(r.q); pkt(S, route(S, q, "sig"), 150, COL.sig, "poll"); } }
    });
    S.poll = S.poll.filter((r) => !r.done || now - r.at < 6000);
  }

  for (const q of S.queues) if (q.stage > 0 && now >= q.stageEnd) finishStage(S, q);
  if (S.eng.status !== "running") return;
  const seq = e.cfg.tickConcurrency === "sequential";
  if (seq && S.queues.some((q) => q.stage > 0)) return;
  const n = S.queues.length;
  for (let i = 0; i < n; i++) {
    const q = S.queues[(e.rr + i) % n];
    if (q.stage > 0 || q.exhausted) continue;
    if (isEdp(q) && !q.wake && now >= q.sweepAt) {
      q.sweepAt = now + 2000;
      if (vis(S, q).length > 0) { q.wake = true; lg(S, "info", "recovery sweep: visible jobs without a trigger", q.cfg.name); }
    }
    const due = isEdp(q) ? q.wake : now >= q.nextAt;
    if (!due) continue;
    startTick(S, q);
    e.rr = (e.rr + i + 1) % n;
    if (seq) break;
  }
}

/* =====================================================================
   UI KIT
   ===================================================================== */
type Act = (fn: () => void) => void;
type P = { S: Sim; act: Act };

const Panel = ({ title, right, children, className }: any) => (
  <section className={cx("border border-neutral-800 bg-neutral-950 rounded-md", className)}>
    <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-neutral-800">
      <h3 className="text-[11px] uppercase tracking-wider text-neutral-400">{title}</h3>
      <div className="flex items-center gap-2">{right}</div>
    </header>
    <div className="p-3">{children}</div>
  </section>
);
const Btn = ({ children, onClick, tone, active, disabled, className, title }: any) => (
  <button title={title} disabled={disabled} onClick={onClick}
    className={cx("px-2.5 py-1 rounded border text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
      tone === "primary" ? "bg-lime-400 text-black border-lime-400 hover:bg-lime-300"
        : tone === "danger" ? "border-red-900 text-red-400 hover:border-red-500"
          : active ? "border-lime-400 text-lime-400" : "border-neutral-700 text-neutral-200 hover:border-neutral-400", className)}>
    {children}
  </button>
);
const Chip = ({ children, tone }: any) => (
  <span className={cx("px-2 py-0.5 rounded border text-[11px]",
    tone === "ok" ? "border-lime-700 text-lime-400" : tone === "warn" ? "border-amber-700 text-amber-400" : tone === "err" ? "border-red-800 text-red-400" : "border-neutral-700 text-neutral-400")}>{children}</span>
);
const Num = ({ label, value, onChange, min = 0, step = 1, w = "w-20" }: any) => (
  <label className="flex items-center justify-between gap-2 text-xs text-neutral-400">
    <span>{label}</span>
    <input type="number" min={min} step={step} value={value}
      onChange={(e) => { const v = Number(e.target.value); if (!Number.isNaN(v)) onChange(Math.max(min, v)); }}
      className={cx("bg-black border border-neutral-700 rounded px-2 py-1 text-neutral-100 text-right", w)} />
  </label>
);
const Sel = ({ label, value, onChange, options }: any) => (
  <label className="flex items-center justify-between gap-2 text-xs text-neutral-400">
    <span>{label}</span>
    <select value={value} onChange={(e) => onChange(e.target.value)} className="bg-black border border-neutral-700 rounded px-2 py-1 text-neutral-100">
      {options.map((o: any) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}
    </select>
  </label>
);
const Toggle = ({ on, onChange, label, disabled }: any) => (
  <button disabled={disabled} onClick={() => onChange(!on)} className="flex items-center gap-2 text-xs text-neutral-300 disabled:opacity-50">
    <span className={cx("w-8 h-4 rounded-full border relative shrink-0", on ? "bg-lime-400 border-lime-400" : "border-neutral-600")}>
      <span className={cx("absolute top-0.5 w-3 h-3 rounded-full", on ? "left-4 bg-black" : "left-0.5 bg-neutral-500")} />
    </span>
    {label}
  </button>
);
const Bar = ({ v, max, tone }: any) => (
  <div className="h-1.5 bg-neutral-900 rounded">
    <div className={cx("h-full rounded", tone === "red" ? "bg-red-500" : "bg-lime-400")} style={{ width: `${Math.min(100, max ? (v / max) * 100 : 0)}%` }} />
  </div>
);
const Th = ({ children }: any) => <th className="text-left font-normal text-neutral-500 px-2 py-1 whitespace-nowrap">{children}</th>;
const Td = ({ children, className }: any) => <td className={cx("px-2 py-1 border-t border-neutral-900 align-top", className)}>{children}</td>;

/* =====================================================================
   LIVE FLOW (SVG)
   ===================================================================== */
function laneStatus(S: Sim, q: Q) {
  const e = S.eng;
  if (!e.running) return "engine stopped";
  if (q.stage > 0) return `tick #${q.ticksTotal + 1} · ${STAGES[q.stage - 1]}`;
  if (e.status !== "running") return e.status;
  if (q.exhausted) return "limit hit · resting";
  if (isEdp(q)) return q.wake ? "woken · starting" : "quiet · waiting for trigger";
  return `next tick in ${fmtS(Math.max(0, q.nextAt - S.now))}`;
}
function FlowSVG({ S, sel, setSel }: { S: Sim; sel: string; setSel: (s: string) => void }) {
  const n = S.queues.length, now = S.now, e = S.eng;
  const engTop = TOP - 30, engB = TOP + n * ROW_H - 22, H = engB + 14 + 64;
  const pm = TOP + (n * ROW_H - 30) / 2;
  const mono = { fontFamily: "ui-monospace,SFMono-Regular,Menlo,monospace" } as React.CSSProperties;
  const T = (x: number, y: number, s: string, fill = "#d4d4d4", size = 11, anchor: any = "start", bold = false) => (
    <text x={x} y={y} fill={fill} fontSize={size} textAnchor={anchor} fontWeight={bold ? 700 : 400} style={mono}>{s}</text>
  );
  return (
    <svg viewBox={`0 0 1000 ${H}`} className="w-full h-auto select-none">
      {T(20, 20, "YOUR CODE · producers", "#737373", 10)}
      {T(200, 20, "POSTGRESQL · PGMQ", "#737373", 10)}
      {T(490, 20, "PULSAR ENGINE · tick lanes", "#737373", 10)}
      {T(790, 20, "YOUR CODE · consumers", "#737373", 10)}

      <rect x={20} y={pm - 30} width={100} height={60} fill="#000" stroke="#404040" rx={4} />
      {T(70, pm - 4, "producer", "#e5e5e5", 12, "middle", true)}
      {T(70, pm + 14, "pgmq.send()", "#737373", 10, "middle")}

      <rect x={470} y={engTop} width={250} height={engB - engTop} fill="#050505" stroke={e.running ? (e.status === "running" ? "#65a30d" : "#d97706") : "#404040"} rx={6} />
      {T(595, engTop + 16, `${e.cfg.runtime} · inv #${e.invocation} · ${e.status}`, "#a3a3a3", 10, "middle")}

      {S.queues.map((q, qi) => {
        const y = TOP + qi * ROW_H, c = q.cfg, edp = isEdp(q);
        const ready = vis(S, q).length, claimed = q.msgs.length - ready;
        const selected = c.name === sel;
        return (
          <g key={c.name}>
            <line x1={120} y1={pm} x2={200} y2={y + 28} stroke="#404040" strokeDasharray="3 3" />
            <line x1={370} y1={y + 28} x2={490} y2={y + 28} stroke="#262626" />
            {edp && <line x1={370} y1={y + 64} x2={490} y2={y + 64} stroke="#713f12" strokeDasharray="3 3" />}
            {edp && T(430, y + 78, TRIG_LABEL[e.cfg.trigger], "#a16207", 9, "middle")}
            <line x1={700} y1={y + 42} x2={790} y2={y + 42} stroke="#262626" />
            <polyline points={`885,${y + 84} 885,${y + 108} 285,${y + 108} 285,${y + 84}`} fill="none" stroke="#14532d" strokeDasharray="4 3" />
            {T(585, y + 118, "ack / nack straight to PGMQ", "#166534", 9, "middle")}

            <rect x={200} y={y} width={170} height={84} fill="#000" stroke="#404040" rx={4} />
            {T(210, y + 18, `pgmq.q_${c.name}`, "#e5e5e5", 12, "start", true)}
            {T(210, y + 38, `ready ${ready} · claimed ${claimed}`, "#38bdf8", 11)}
            {T(210, y + 56, `archive a_${c.name}: ${q.arch.length}`, "#737373", 10)}
            {T(210, y + 74, `msgs total ${q.nextId - 1}`, "#525252", 10)}

            <g onClick={() => setSel(c.name)} style={{ cursor: "pointer" }}>
              <rect x={490} y={y} width={210} height={84} fill="#000" stroke={selected ? "#a3e635" : "#404040"} rx={4} />
              {T(500, y + 18, c.name, "#e5e5e5", 12, "start", true)}
              {T(500, y + 34, `${edp ? "EDP" : "IDP"} · ${edp ? TRIG_LABEL[e.cfg.trigger] : c.profile} · c${c.concurrency} n${c.n}`, "#a3a3a3", 10)}
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <circle key={i} cx={505 + i * 22} cy={y + 52} r={5} fill={q.stage === i + 1 ? "#a3e635" : q.stage > i + 1 ? "#4d7c0f" : "#262626"} />
              ))}
              {T(500, y + 74, laneStatus(S, q), q.stage > 0 ? "#a3e635" : "#737373", 10)}
            </g>

            <rect x={790} y={y} width={190} height={84} fill="#000" stroke={c.online ? "#404040" : "#7f1d1d"} rx={4} />
            {T(800, y + 18, `${c.name} consumer`, "#e5e5e5", 12, "start", true)}
            {T(800, y + 34, `${c.consumerType} · ${c.online ? "online" : "OFFLINE"} · ${q.slots.length}/${c.concurrency} busy`, c.online ? "#a3a3a3" : "#f87171", 10)}
            {Array.from({ length: Math.min(c.concurrency, 11) }).map((_, i) => {
              const s = q.slots[i], frac = s ? s.idx / s.ids.length : 0;
              return (
                <g key={i}>
                  <rect x={800 + i * 16} y={y + 46} width={12} height={26} fill="none" stroke={s ? (s.dead ? "#7f1d1d" : "#65a30d") : "#262626"} />
                  {s && <rect x={800 + i * 16} y={y + 72 - Math.max(3, 26 * frac)} width={12} height={Math.max(3, 26 * frac)} fill={s.dead ? "#ef4444" : "#a3e635"} />}
                </g>
              );
            })}
          </g>
        );
      })}

      <rect x={470} y={engB + 14} width={250} height={50} fill="#000" stroke="#5b21b6" rx={4} />
      {T(595, engB + 34, `hot state → ${S.redis ? "Redis" : "PostgreSQL unlogged table"}`, "#c4b5fd", 11, "middle", true)}
      {T(595, engB + 52, `${S.hot.size} keys · slots ${slotsInUse(S)}/${e.cfg.maxGlobalConcurrency}`, "#7c3aed", 10, "middle")}

      {S.pkts.map((p) => {
        if (now < p.born) return null;
        const t = Math.min(1, (now - p.born) / p.dur), [x, y] = along(p.path, t);
        return (
          <g key={p.id}>
            <circle cx={x} cy={y} r={4.5} fill={p.color} />
            {p.label && T(x, y - 8, p.label, p.color, 9, "middle")}
          </g>
        );
      })}
    </svg>
  );
}
const Legend = () => (
  <div className="flex flex-wrap gap-3 text-[11px] text-neutral-400">
    {([["send", "pgmq.send"], ["sig", "event trigger"], ["pull", "claim (pgmq.read)"], ["disp", "dispatch to consumer"], ["ack", "ack"], ["nack", "nack / fail"], ["state", "hot-state write"]] as [keyof typeof COL, string][]).map(([k, l]) => (
      <span key={k} className="flex items-center gap-1"><i className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: COL[k] }} />{l}</span>
    ))}
  </div>
);

/* ---------- tick inspector ---------- */
function Inspector({ S, q }: { S: Sim; q?: Q }) {
  if (!q) return null;
  const e = S.eng, live = q.stage > 0, steps = live ? q.plan!.steps : q.lastSteps;
  const seq = e.cfg.tickConcurrency === "sequential";
  return (
    <Panel title={`Tick inspector · ${q.cfg.name}`} right={<Chip>{live ? `tick #${q.tickId} in progress` : q.lastSteps.length ? "last completed tick" : "no tick yet"}</Chip>}>
      <div className="grid md:grid-cols-2 gap-3 mb-3">
        <div>
          <div className="flex justify-between text-[11px] text-neutral-500 mb-1"><span>queue ticks this cycle</span><span>{q.ticksRun}/{q.cfg.cycleTickLimit}</span></div>
          <Bar v={q.ticksRun} max={q.cfg.cycleTickLimit} />
        </div>
        <div>
          <div className="flex justify-between text-[11px] text-neutral-500 mb-1"><span>{seq ? "engine cycleTickLimit (shared)" : "engine cap (per queue)"}</span><span>{seq ? e.ticksRun : q.ticksRun}/{e.cfg.cycleTickLimit}</span></div>
          <Bar v={seq ? e.ticksRun : q.ticksRun} max={e.cfg.cycleTickLimit} />
        </div>
      </div>
      <ol className="space-y-1">
        {STAGES.map((s, i) => (
          <li key={s} className={cx("flex gap-2 text-xs rounded px-2 py-1 border", q.stage === i + 1 ? "border-lime-500 text-lime-300" : "border-neutral-900 text-neutral-400")}>
            <span className="w-5 text-neutral-600">{i + 1}</span>
            <span className="w-24 shrink-0 text-neutral-300">{s}</span>
            <span className="break-words min-w-0">{steps[i] ?? (live && q.stage === i + 1 ? "running…" : "—")}</span>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-neutral-600 mt-2">Stages are slowed ×{SCALE} so you can see them. Redis shortens the hot-state stages; Postgres-only is slower.</p>
    </Panel>
  );
}

/* =====================================================================
   TABS
   ===================================================================== */
function FlowTab({ S, act, sel, setSel }: P & { sel: string; setSel: (s: string) => void }) {
  const q = S.queues.find((x) => x.cfg.name === sel) ?? S.queues[0];
  return (
    <div className="space-y-4">
      <Panel title="Live flow" right={<span className="text-[11px] text-neutral-500">click a lane to inspect its ticks</span>}>
        {S.queues.length ? <FlowSVG S={S} sel={q?.cfg.name ?? ""} setSel={setSel} /> : <p className="text-neutral-500 text-xs">No queues. Create one in the PGMQ tab.</p>}
        <div className="mt-2"><Legend /></div>
      </Panel>
      <Panel title="Producers (your application code)">
        <div className="flex flex-wrap gap-4">
          {S.queues.map((x) => (
            <div key={x.cfg.name} className="flex items-center gap-2 text-xs">
              <span className="text-neutral-300">{x.cfg.name}</span>
              <Btn onClick={() => act(() => send(S, x, 1))}>+1</Btn>
              <Btn onClick={() => act(() => send(S, x, 10))}>+10</Btn>
              <Btn onClick={() => act(() => send(S, x, 50))}>+50</Btn>
            </div>
          ))}
        </div>
      </Panel>
      <Inspector S={S} q={q} />
    </div>
  );
}

function StorageTab({ S, act }: P) {
  const hotRows = S.hot.size;
  const jobsPerS = S.doneTimes.length / 5, opsPerS = S.opTimes.length / 5;
  const durable = S.queues.reduce((a, q) => a + q.msgs.length, 0);
  return (
    <div className="space-y-4">
      <div className="grid md:grid-cols-2 gap-4">
        <Panel title="PostgreSQL driver" right={<Chip tone="ok">required</Chip>}>
          <ul className="text-xs text-neutral-400 space-y-1">
            <li>• Stores tables and metadata that persist.</li>
            <li>• Hosts the <span className="text-neutral-200">pgmq</span> extension that manages the queues ({S.queues.length} queues · {durable} durable messages).</li>
            <li>• {S.redis ? "Hot operational state is NOT here while Redis is on." : `Hot operational state lives in an unlogged table (${hotRows} rows).`}</li>
          </ul>
          <div className="mt-3"><Toggle on disabled label="enabled (PGMQ needs it)" onChange={() => {}} /></div>
        </Panel>
        <Panel title="Redis driver" right={<Chip tone={S.redis ? "ok" : undefined}>{S.redis ? "on" : "off · optional"}</Chip>}>
          <ul className="text-xs text-neutral-400 space-y-1">
            <li>• Optional cache driver of the unified storage.</li>
            <li>• Takes over hot state: locks, worker slots, tick counters.</li>
            <li>• Shorter hot-state stages → faster ticks → more throughput.</li>
          </ul>
          <div className="mt-3">
            <Toggle on={S.redis} label={S.redis ? "Redis enabled" : "Redis disabled"}
              onChange={(v: boolean) => act(() => { S.redis = v; lg(S, "info", `unified storage: hot state now on ${v ? "Redis" : "unlogged PostgreSQL table"} (strategy AUTO)`); })} />
          </div>
        </Panel>
      </div>
      <Panel title="Unified storage" right={<Chip>strategy: AUTO</Chip>}>
        <div className="grid sm:grid-cols-4 gap-3 text-xs">
          <div><div className="text-neutral-500">hot state backend</div><div className="text-neutral-100">{S.redis ? "Redis" : "unlogged PG table"}</div></div>
          <div><div className="text-neutral-500">op latency (model)</div><div className="text-neutral-100">{S.redis ? "~1 ms" : "~8 ms"}</div></div>
          <div><div className="text-neutral-500">hot-state ops / s</div><div className="text-neutral-100">{opsPerS.toFixed(1)}</div></div>
          <div><div className="text-neutral-500">jobs completed / s</div><div className="text-neutral-100">{jobsPerS.toFixed(1)}</div></div>
        </div>
        <p className="text-xs text-neutral-500 mt-3">
          Unlogged tables skip write-ahead logging, so a database crash truncates them. That only resets the engine's transient state — durable PGMQ queues are never affected.
        </p>
        <div className="mt-3 flex gap-2">
          <Btn tone="danger" onClick={() => act(() => { S.hot.clear(); lg(S, "err", S.redis ? "Redis flushed" : "simulated PostgreSQL crash: unlogged hot-state table truncated (PGMQ untouched)"); })}>
            {S.redis ? "Flush Redis" : "Simulate DB crash (truncate unlogged table)"}
          </Btn>
        </div>
      </Panel>
    </div>
  );
}

function EngineTab({ S, act }: P) {
  const e = S.eng, c = e.cfg, rt = RT[c.runtime], pers = c.runtime === "PERSISTENT";
  const set = (k: keyof EngCfg, v: any) => act(() => { (c as any)[k] = v; });
  const rem = pers ? null : Math.max(0, c.timeoutSec * 1000 - (S.now - e.runStart));
  return (
    <div className="space-y-4">
      <Panel title="Run state" right={
        <>
          {e.running ? <Btn tone="danger" onClick={() => act(() => stopEngine(S))}>Stop engine</Btn> : <Btn tone="primary" onClick={() => act(() => newInvocation(S, "started manually"))}>Start engine</Btn>}
          <Btn disabled={!e.running} onClick={() => act(() => forceCycleEnd(S))}>{pers ? "Force cycle rollover" : "Force handoff"}</Btn>
        </>}>
        <div className="grid sm:grid-cols-4 gap-3 text-xs">
          <div><div className="text-neutral-500">status</div><div className="text-neutral-100">{e.status}</div></div>
          <div><div className="text-neutral-500">invocation</div><div className="text-neutral-100">#{e.invocation}</div></div>
          <div><div className="text-neutral-500">handoffs so far</div><div className="text-neutral-100">{e.handoffs}</div></div>
          <div><div className="text-neutral-500">ticks this cycle (shared)</div><div className="text-neutral-100">{e.ticksRun}/{c.cycleTickLimit}</div></div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4 mt-3">
          <div>
            <div className="flex justify-between text-[11px] text-neutral-500 mb-1"><span>host clock</span><span>{rem === null ? "persistent: no host timeout" : `${fmtS(rem)} left of ${c.timeoutSec}s`}</span></div>
            <Bar v={rem ?? 0} max={c.timeoutSec * 1000} tone={rem !== null && rem < 4000 ? "red" : undefined} />
          </div>
          <div>
            <div className="flex justify-between text-[11px] text-neutral-500 mb-1"><span>global worker slots</span><span>{slotsInUse(S)}/{c.maxGlobalConcurrency}</span></div>
            <Bar v={slotsInUse(S)} max={c.maxGlobalConcurrency} />
          </div>
        </div>
        {e.status !== "running" && e.running && <p className="text-xs text-amber-400 mt-2">{e.status === "handoff" ? `handoff: ${e.reason}` : `self-invoking in ${fmtS(Math.max(0, e.restartAt - S.now))}`}</p>}
      </Panel>

      <Panel title="Runtime">
        <div className="flex flex-wrap gap-2 mb-3">
          {(Object.keys(RT) as Runtime[]).map((r) => <Btn key={r} active={c.runtime === r} onClick={() => act(() => setRuntime(S, r))}>{r}</Btn>)}
        </div>
        <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
          <dt className="text-neutral-500">target platforms</dt><dd className="sm:-mt-0">{rt.targets}</dd>
          <dt className="text-neutral-500">selfURL</dt><dd>{rt.selfURL}</dd>
          <dt className="text-neutral-500">recommended cycleTickLimit</dt><dd>{rt.rec}</dd>
          <dt className="text-neutral-500">self-restarts</dt><dd>{rt.restarts}</dd>
        </dl>
      </Panel>

      <div className="grid md:grid-cols-2 gap-4">
        <Panel title="Engine configuration">
          <div className="space-y-2">
            <Num label="cycleTickLimit" value={c.cycleTickLimit} min={1} onChange={(v: number) => set("cycleTickLimit", v)} />
            <Sel label="tickConcurrency" value={c.tickConcurrency} onChange={(v: string) => set("tickConcurrency", v)} options={[["sequential", "sequential (queues take turns)"], ["parallel", "parallel (all queues at once)"]]} />
            <Num label="maxGlobalConcurrency" value={c.maxGlobalConcurrency} min={1} onChange={(v: number) => set("maxGlobalConcurrency", v)} />
            <Num label="globalMaxJobsPerTick" value={c.globalMaxJobsPerTick} min={1} w="w-28" onChange={(v: number) => set("globalMaxJobsPerTick", v)} />
            <Num label="healthCheckIntervalSec" value={c.healthCheckSec} min={1} onChange={(v: number) => set("healthCheckSec", v)} />
            {!pers && <Num label="timeoutSec (demo-scaled)" value={c.timeoutSec} min={5} onChange={(v: number) => set("timeoutSec", v)} />}
            {!pers && <Num label="selfRestartIntervalSec" value={c.selfRestartSec} min={1} onChange={(v: number) => set("selfRestartSec", v)} />}
          </div>
        </Panel>
        <Panel title="Event trigger strategy">
          <div className="flex flex-wrap gap-2 mb-3">
            {(Object.keys(TRIG_LABEL) as Trigger[]).map((t) => <Btn key={t} active={c.trigger === t} onClick={() => set("trigger", t)}>{TRIG_LABEL[t]}</Btn>)}
          </div>
          <ul className="text-xs text-neutral-400 space-y-1">
            <li className={c.trigger === "WEBHOOK" ? "text-neutral-100" : ""}>• webhook — the DB trigger sends an HTTP request over the network to the engine.</li>
            <li className={c.trigger === "POSTGRES_NOTIFY" ? "text-neutral-100" : ""}>• pg_notify — engine LISTENs on a channel over a TCP connection; the trigger notifies it.</li>
            <li className={c.trigger === "POLLING" ? "text-neutral-100" : ""}>• polling — the trigger inserts a row into a polling table; the engine polls it.</li>
          </ul>
          {c.trigger === "POLLING" && <div className="mt-3"><Num label="poolingIntervalMS" value={c.poolingIntervalMS} min={50} step={50} w="w-24" onChange={(v: number) => set("poolingIntervalMS", v)} /></div>}
          <p className="text-[11px] text-neutral-600 mt-3">Only event-driven queues react to triggers; interval-driven queues tick on their profile interval.</p>
        </Panel>
      </div>
    </div>
  );
}

function QueueCard({ S, act, q, sel, setSel }: P & { q: Q; sel: string; setSel: (s: string) => void }) {
  const c = q.cfg;
  const set = (k: keyof QCfg, v: any) => act(() => {
    (c as any)[k] = v;
    if (k === "pooler" || k === "profile" || k === "customMs") { q.nextAt = S.now + 100; if (isEdp(q) && vis(S, q).length) q.wake = true; }
  });
  return (
    <Panel title={`queue · ${c.name}`} className={sel === c.name ? "border-lime-700" : ""}
      right={<><Btn onClick={() => setSel(c.name)}>inspect</Btn><Btn tone="danger" onClick={() => act(() => removeQueue(S, q))}>drop</Btn></>}>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="space-y-2">
          <div className="text-[11px] uppercase text-neutral-500">queue config</div>
          <Sel label="pooler" value={c.pooler} onChange={(v: string) => set("pooler", v)} options={[["interval-driven-pooler", "interval-driven"], ["event-driven-pooler", "event-driven"]]} />
          {!isEdp(q) && <Sel label="profile" value={c.profile} onChange={(v: string) => set("profile", v)} options={(Object.keys(PROFILE_MS) as Profile[]).map((p) => [p, p === "custom" ? "custom" : `${p} (${PROFILE_MS[p]}ms)`])} />}
          {!isEdp(q) && c.profile === "custom" && <Num label="custom interval ms" value={c.customMs} min={50} w="w-24" onChange={(v: number) => set("customMs", v)} />}
          <Num label="concurrency" value={c.concurrency} min={1} onChange={(v: number) => set("concurrency", v)} />
          <Num label="batch size n" value={c.n} min={1} onChange={(v: number) => set("n", v)} />
          <Num label="maxJobsPerTick" value={c.maxJobsPerTick} min={1} onChange={(v: number) => set("maxJobsPerTick", v)} />
          <Num label="cycleTickLimit" value={c.cycleTickLimit} min={1} onChange={(v: number) => set("cycleTickLimit", v)} />
        </div>
        <div className="space-y-2">
          <div className="text-[11px] uppercase text-neutral-500">consumer (client)</div>
          <Sel label="type" value={c.consumerType} onChange={(v: string) => set("consumerType", v)} options={[["http", "http"], ["socket", "socket"]]} />
          <Toggle on={c.online} label={c.online ? "online" : "offline"} onChange={(v: boolean) => set("online", v)} />
          <Num label="processing ms / job" value={c.procMs} min={50} step={50} w="w-24" onChange={(v: number) => set("procMs", v)} />
          <Num label="failure %" value={c.failPct} min={0} onChange={(v: number) => set("failPct", Math.min(100, v))} />
          <Num label="max retries" value={c.maxRetries} min={1} onChange={(v: number) => set("maxRetries", v)} />
          <Toggle on={c.removeOnComplete} label="removeOnComplete (else archive)" onChange={(v: boolean) => set("removeOnComplete", v)} />
          <Toggle on={c.removeOnFail} label="removeOnFail (else archive)" onChange={(v: boolean) => set("removeOnFail", v)} />
          <Btn tone="danger" onClick={() => act(() => {
            let k = 0; q.slots.forEach((s) => { if (!s.dead) { s.dead = true; s.deadAt = S.now; k++; } });
            lg(S, "err", `consumer crashed — ${k} worker(s) abandoned; claimed jobs stay invisible until vt (${VT / 1000}s) expires`, c.name);
          })}>Crash consumer</Btn>
        </div>
        <div className="space-y-2">
          <div className="text-[11px] uppercase text-neutral-500">producer</div>
          <div className="flex gap-2 flex-wrap">
            <Btn onClick={() => act(() => send(S, q, 1))}>+1</Btn>
            <Btn onClick={() => act(() => send(S, q, 10))}>+10</Btn>
            <Btn onClick={() => act(() => send(S, q, 100))}>+100</Btn>
          </div>
          <Num label="auto producer (jobs/s)" value={c.autoRate} min={0} step={0.5} onChange={(v: number) => set("autoRate", v)} />
          <div className="text-xs text-neutral-500 pt-2">
            requested per tick = {c.concurrency}×{c.n} = <span className="text-neutral-200">{c.concurrency * c.n}</span>
            {c.concurrency * c.n > c.maxJobsPerTick && <span className="text-amber-400"> &gt; maxJobsPerTick → workers scaled down</span>}
          </div>
        </div>
      </div>
    </Panel>
  );
}
function QueuesTab({ S, act, sel, setSel }: P & { sel: string; setSel: (s: string) => void }) {
  const [nm, setNm] = useState(""); const [pl, setPl] = useState<Pooler>("interval-driven-pooler"); const [err, setErr] = useState("");
  return (
    <div className="space-y-4">
      <Panel title="Add queue (pgmq.create + register in engine)">
        <div className="flex flex-wrap items-center gap-2">
          <input value={nm} onChange={(e) => setNm(e.target.value)} placeholder="queue_name" className="bg-black border border-neutral-700 rounded px-2 py-1 text-xs w-40" />
          <select value={pl} onChange={(e) => setPl(e.target.value as Pooler)} className="bg-black border border-neutral-700 rounded px-2 py-1 text-xs">
            <option value="interval-driven-pooler">interval-driven</option><option value="event-driven-pooler">event-driven</option>
          </select>
          <Btn tone="primary" onClick={() => act(() => { const r = addQueue(S, nm.trim(), { pooler: pl }); setErr(r); if (!r) setNm(""); })}>Create</Btn>
          {err && <span className="text-xs text-red-400">{err}</span>}
        </div>
      </Panel>
      {S.queues.map((q) => <QueueCard key={q.cfg.name} S={S} act={act} q={q} sel={sel} setSel={setSel} />)}
    </div>
  );
}

function PgTab({ S, act, sel, setSel }: P & { sel: string; setSel: (s: string) => void }) {
  const [sub, setSub] = useState<"pgmq" | "pulsar">("pgmq");
  const [tbl, setTbl] = useState<"q" | "a">("q");
  const [payload, setPayload] = useState('{"hello":"pulsar"}');
  const [nm, setNm] = useState(""); const [pl, setPl] = useState<Pooler>("interval-driven-pooler"); const [err, setErr] = useState("");
  const q = S.queues.find((x) => x.cfg.name === sel) ?? S.queues[0];
  const e = S.eng;
  const trig = e.cfg.trigger === "WEBHOOK" ? "PERFORM net.http_post(url := '<engine>/trigger', body := jsonb_build_object('queue', TG_ARGV[0]));"
    : e.cfg.trigger === "POSTGRES_NOTIFY" ? `PERFORM pg_notify('pulsar_${e.cfg.instanceId}', TG_ARGV[0]);`
      : "INSERT INTO pulsar.event_poll(queue) VALUES (TG_ARGV[0]);";
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Btn active={sub === "pgmq"} onClick={() => setSub("pgmq")}>PGMQ viewer</Btn>
        <Btn active={sub === "pulsar"} onClick={() => setSub("pulsar")}>Pulsar tables (read-only)</Btn>
      </div>

      {sub === "pgmq" && (
        <>
          <Panel title="Create queue (pgmq.create)">
            <div className="flex flex-wrap items-center gap-2">
              <input value={nm} onChange={(e) => setNm(e.target.value)} placeholder="queue_name" className="bg-black border border-neutral-700 rounded px-2 py-1 text-xs w-40" />
              <select value={pl} onChange={(e) => setPl(e.target.value as Pooler)} className="bg-black border border-neutral-700 rounded px-2 py-1 text-xs">
                <option value="interval-driven-pooler">interval-driven</option><option value="event-driven-pooler">event-driven</option>
              </select>
              <Btn tone="primary" onClick={() => act(() => { const r = addQueue(S, nm.trim(), { pooler: pl }); setErr(r); if (!r) { setSel(nm.trim()); setNm(""); } })}>Create</Btn>
              {err && <span className="text-xs text-red-400">{err}</span>}
            </div>
          </Panel>
          <div className="grid lg:grid-cols-[220px_1fr] gap-4">
            <Panel title="Queues">
              <ul className="space-y-1">
                {S.queues.map((x) => (
                  <li key={x.cfg.name}>
                    <button onClick={() => setSel(x.cfg.name)} className={cx("w-full text-left px-2 py-1.5 rounded border text-xs", x.cfg.name === q?.cfg.name ? "border-lime-500 text-lime-300" : "border-neutral-800 text-neutral-300 hover:border-neutral-600")}>
                      <div>{x.cfg.name}</div>
                      <div className="text-[10px] text-neutral-500">{x.msgs.length} in queue · {x.arch.length} archived</div>
                    </button>
                  </li>
                ))}
                {!S.queues.length && <li className="text-xs text-neutral-500">no queues</li>}
              </ul>
            </Panel>
            {q && (
              <div className="space-y-4 min-w-0">
                <Panel title={`pgmq.metrics('${q.cfg.name}')`}>
                  {(() => {
                    const v = vis(S, q).length;
                    const oldest = q.msgs.length ? S.now - Math.min(...q.msgs.map((m) => m.enq)) : 0;
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                        <div><div className="text-neutral-500">queue_length</div>{q.msgs.length}</div>
                        <div><div className="text-neutral-500">visible</div>{v}</div>
                        <div><div className="text-neutral-500">claimed (vt in future)</div>{q.msgs.length - v}</div>
                        <div><div className="text-neutral-500">oldest msg age</div>{fmtS(oldest)}</div>
                        <div><div className="text-neutral-500">total_messages</div>{q.nextId - 1}</div>
                      </div>
                    );
                  })()}
                </Panel>
                {isEdp(q) && (
                  <Panel title="DB trigger on insert (illustrative)">
                    <pre className="text-[11px] text-amber-300 whitespace-pre-wrap">{`AFTER INSERT ON pgmq.q_${q.cfg.name}  →  ${trig}`}</pre>
                    <p className="text-[11px] text-neutral-500 mt-1">strategy: {TRIG_LABEL[e.cfg.trigger]} · fired {q.fires}× · coalesced {q.coalesced}× (a burst does not mean one tick per job)</p>
                  </Panel>
                )}
                <Panel title={tbl === "q" ? `pgmq.q_${q.cfg.name}` : `pgmq.a_${q.cfg.name} (archive)`}
                  right={
                    <>
                      <Btn active={tbl === "q"} onClick={() => setTbl("q")}>queue</Btn>
                      <Btn active={tbl === "a"} onClick={() => setTbl("a")}>archive</Btn>
                      <Btn onClick={() => act(() => { q.msgs = []; lg(S, "warn", `pgmq.purge_queue('${q.cfg.name}')`, q.cfg.name); })}>purge</Btn>
                    </>}>
                  <div className="flex gap-2 mb-3">
                    <input value={payload} onChange={(e) => setPayload(e.target.value)} className="flex-1 bg-black border border-neutral-700 rounded px-2 py-1 text-xs" />
                    <Btn tone="primary" onClick={() => act(() => send(S, q, 1, payload))}>pgmq.send</Btn>
                  </div>
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    {tbl === "q" ? (
                      <table className="w-full text-xs">
                        <thead><tr><Th>msg_id</Th><Th>read_ct</Th><Th>age</Th><Th>vt</Th><Th>status</Th><Th>message</Th><Th></Th></tr></thead>
                        <tbody>
                          {q.msgs.slice(0, 100).map((m) => {
                            const claimed = m.vt > S.now;
                            return (
                              <tr key={m.id}>
                                <Td>{m.id}</Td><Td>{m.reads}</Td><Td>{fmtS(S.now - m.enq)}</Td>
                                <Td>{claimed ? `+${fmtS(m.vt - S.now)}` : "now"}</Td>
                                <Td><Chip tone={claimed ? "warn" : "ok"}>{claimed ? "claimed" : "ready"}</Chip></Td>
                                <Td className="text-neutral-400 break-all">{m.payload}</Td>
                                <Td><Btn tone="danger" onClick={() => act(() => { q.msgs = q.msgs.filter((x) => x !== m); })}>×</Btn></Td>
                              </tr>
                            );
                          })}
                          {!q.msgs.length && <tr><Td className="text-neutral-600">empty</Td></tr>}
                        </tbody>
                      </table>
                    ) : (
                      <table className="w-full text-xs">
                        <thead><tr><Th>msg_id</Th><Th>read_ct</Th><Th>archived</Th><Th>result</Th><Th>message</Th></tr></thead>
                        <tbody>
                          {q.arch.slice(-100).reverse().map((m) => (
                            <tr key={m.id + "-" + m.at}><Td>{m.id}</Td><Td>{m.reads}</Td><Td>{fmtS(S.now - m.at)} ago</Td><Td><Chip tone={m.result === "done" ? "ok" : "err"}>{m.result}</Chip></Td><Td className="text-neutral-400 break-all">{m.payload}</Td></tr>
                          ))}
                          {!q.arch.length && <tr><Td className="text-neutral-600">empty — turn off removeOnComplete / removeOnFail to archive instead of delete</Td></tr>}
                        </tbody>
                      </table>
                    )}
                  </div>
                  {q.msgs.length > 100 && tbl === "q" && <p className="text-[11px] text-neutral-600 mt-1">showing first 100 of {q.msgs.length}</p>}
                </Panel>
              </div>
            )}
          </div>
        </>
      )}

      {sub === "pulsar" && (
        <div className="space-y-4">
          <p className="text-xs text-neutral-500">Tables Pulsar creates in your database. They are read-only here: they are owned by the engine.</p>
          <Panel title="pulsar.instances" right={<Chip>read-only</Chip>}>
            <table className="w-full text-xs"><thead><tr><Th>instance_id</Th><Th>runtime</Th><Th>invocation</Th><Th>status</Th><Th>tick_mode</Th></tr></thead>
              <tbody><tr><Td>{e.cfg.instanceId}</Td><Td>{e.cfg.runtime}</Td><Td>#{e.invocation}</Td><Td>{e.status}</Td><Td>{e.cfg.tickConcurrency}</Td></tr></tbody></table>
          </Panel>
          <Panel title="pulsar.event_poll" right={<Chip>read-only</Chip>}>
            <table className="w-full text-xs"><thead><tr><Th>id</Th><Th>queue</Th><Th>inserted</Th><Th>consumed</Th></tr></thead>
              <tbody>
                {S.poll.slice(-30).reverse().map((r) => <tr key={r.id}><Td>{r.id}</Td><Td>{r.q}</Td><Td>{fmtS(S.now - r.at)} ago</Td><Td>{r.done ? "yes" : "no"}</Td></tr>)}
                {!S.poll.length && <tr><Td className="text-neutral-600">empty — used when the strategy is polling (currently: {TRIG_LABEL[e.cfg.trigger]})</Td></tr>}
              </tbody></table>
          </Panel>
          <Panel title="pulsar.hot_state (UNLOGGED)" right={<Chip>read-only</Chip>}>
            {S.redis ? <p className="text-xs text-neutral-500">Redis is enabled — hot state lives there, this table is unused.</p> : (
              <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><Th>key</Th><Th>value</Th><Th>updated</Th></tr></thead>
                <tbody>
                  {Array.from(S.hot.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => <tr key={k}><Td className="text-neutral-300 break-all">{k}</Td><Td className="text-neutral-500 break-all">{v.v}</Td><Td>{fmtS(S.now - v.t)} ago</Td></tr>)}
                  {!S.hot.size && <tr><Td className="text-neutral-600">empty</Td></tr>}
                </tbody></table></div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

function RedisTab({ S, act }: P) {
  if (!S.redis) return (
    <Panel title="Redis viewer"><p className="text-xs text-neutral-500">Redis driver is disabled. Enable it in the Storage tab; hot state will then show up here.</p>
      <div className="mt-3"><Btn tone="primary" onClick={() => act(() => { S.redis = true; lg(S, "info", "Redis enabled"); })}>Enable Redis</Btn></div></Panel>
  );
  const rows = Array.from(S.hot.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  return (
    <Panel title={`Redis · ${rows.length} keys`} right={<Btn tone="danger" onClick={() => act(() => { S.hot.clear(); lg(S, "err", "FLUSHDB executed in Redis viewer"); })}>flush all</Btn>}>
      <p className="text-[11px] text-neutral-500 mb-2">You can only delete keys. Try deleting the engine lock or a worker slot and watch the telemetry log: the engine heals the lock, a deleted slot frees capacity early.</p>
      <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead><tr><Th>key</Th><Th>type</Th><Th>value</Th><Th>updated</Th><Th></Th></tr></thead>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <Td className="text-neutral-300 break-all">{k}</Td>
              <Td>{k.includes(":tick:") ? "hash" : "string"}</Td>
              <Td className="text-neutral-500 break-all">{v.v}</Td>
              <Td>{fmtS(S.now - v.t)} ago</Td>
              <Td><Btn tone="danger" onClick={() => act(() => { S.hot.delete(k); lg(S, "warn", `DEL ${k} (from Redis viewer)`); })}>DEL</Btn></Td>
            </tr>
          ))}
          {!rows.length && <tr><Td className="text-neutral-600">no keys</Td></tr>}
        </tbody></table></div>
    </Panel>
  );
}

function TelemetryTab({ S, act, sel, setSel }: P & { sel: string; setSel: (s: string) => void }) {
  const [fq, setFq] = useState("all"); const [fl, setFl] = useState("all");
  const q = S.queues.find((x) => x.cfg.name === sel) ?? S.queues[0];
  const e = S.eng;
  const logs = S.log.filter((l) => (fq === "all" || l.q === fq) && (fl === "all" || l.lvl === fl)).slice(0, 80);
  const lc: Record<string, string> = { info: "text-neutral-300", ok: "text-lime-400", warn: "text-amber-400", err: "text-red-400", tick: "text-neutral-600" };
  return (
    <div className="space-y-4">
      <Panel title="Engine">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div><div className="text-neutral-500">jobs completed / s</div>{(S.doneTimes.length / 5).toFixed(1)}</div>
          <div><div className="text-neutral-500">hot-state ops / s</div>{(S.opTimes.length / 5).toFixed(1)}</div>
          <div><div className="text-neutral-500">invocation</div>#{e.invocation} · {e.status}</div>
          <div><div className="text-neutral-500">handoffs</div>{e.handoffs}</div>
          <div><div className="text-neutral-500">slots</div>{slotsInUse(S)}/{e.cfg.maxGlobalConcurrency}</div>
        </div>
      </Panel>
      <Panel title="Per-queue telemetry">
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead><tr><Th>queue</Th><Th>pooler</Th><Th>cycle ticks</Th><Th>total ticks</Th><Th>triggers / coalesced</Th><Th>avg pickup wait</Th><Th>workers</Th><Th>ready / claimed</Th><Th>done</Th><Th>retries</Th><Th>failed</Th></tr></thead>
          <tbody>
            {S.queues.map((x) => {
              const v = vis(S, x).length;
              return (
                <tr key={x.cfg.name} onClick={() => setSel(x.cfg.name)} className={cx("cursor-pointer hover:bg-neutral-900", x.cfg.name === q?.cfg.name && "bg-neutral-900")}>
                  <Td className="text-neutral-100">{x.cfg.name}</Td>
                  <Td>{isEdp(x) ? `EDP · ${TRIG_LABEL[e.cfg.trigger]}` : `IDP · ${x.cfg.profile}`}</Td>
                  <Td>{x.ticksRun}/{x.cfg.cycleTickLimit}</Td><Td>{x.ticksTotal}</Td>
                  <Td>{isEdp(x) ? `${x.fires} / ${x.coalesced}` : "—"}</Td>
                  <Td>{x.waitN ? `${Math.round(x.waitSum / x.waitN)} ms` : "—"}</Td>
                  <Td>{x.slots.length}/{x.cfg.concurrency}</Td><Td>{v} / {x.msgs.length - v}</Td>
                  <Td>{x.done}</Td><Td>{x.retries}</Td><Td>{x.failed}</Td>
                </tr>
              );
            })}
          </tbody></table></div>
        <p className="text-[11px] text-neutral-600 mt-2">Pickup wait is in demo ms: event-driven queues wake on a trigger, interval-driven queues wait for their next interval.</p>
      </Panel>
      <Inspector S={S} q={q} />
      {q && (
        <Panel title={`Tick history · ${q.cfg.name}`}>
          <div className="overflow-x-auto max-h-72 overflow-y-auto"><table className="w-full text-xs">
            <thead><tr><Th>tick</Th><Th>started</Th><Th>cost</Th><Th>request</Th><Th>workers</Th><Th>pulled</Th><Th>outcome</Th></tr></thead>
            <tbody>
              {q.hist.map((h) => <tr key={h.id}><Td>#{h.id}</Td><Td>{fmtS(h.at)}</Td><Td>{h.cost} ms</Td><Td>{h.req}→{h.jobs}</Td><Td>{h.workers}</Td><Td>{h.pulled}</Td><Td className="text-neutral-400">{h.outcome}</Td></tr>)}
              {!q.hist.length && <tr><Td className="text-neutral-600">no ticks yet</Td></tr>}
            </tbody></table></div>
        </Panel>
      )}
      <Panel title="Event log" right={
        <>
          <select value={fq} onChange={(e) => setFq(e.target.value)} className="bg-black border border-neutral-700 rounded px-1 py-0.5 text-[11px]">
            <option value="all">all queues</option>{S.queues.map((x) => <option key={x.cfg.name} value={x.cfg.name}>{x.cfg.name}</option>)}
          </select>
          <select value={fl} onChange={(e) => setFl(e.target.value)} className="bg-black border border-neutral-700 rounded px-1 py-0.5 text-[11px]">
            {["all", "info", "ok", "warn", "err", "tick"].map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <Btn onClick={() => act(() => { S.log = []; })}>clear</Btn>
        </>}>
        <div className="font-mono text-[11px] max-h-80 overflow-y-auto space-y-0.5">
          {logs.map((l, i) => (
            <div key={i} className={lc[l.lvl]}><span className="text-neutral-600">{fmtS(l.t).padStart(7)} </span>{l.q && <span className="text-neutral-500">[{l.q}] </span>}{l.msg}</div>
          ))}
          {!logs.length && <div className="text-neutral-600">nothing yet</div>}
        </div>
      </Panel>
    </div>
  );
}

/* =====================================================================
   APP
   ===================================================================== */
export default function PulsarPlayground() {
  const ref = useRef<Sim | null>(null);
  if (!ref.current) ref.current = createSim();
  const S = ref.current;
  const [, force] = useState(0);
  const [tab, setTab] = useState<Tab>("flow");
  const [sel, setSel] = useState("scrape");
  const act: Act = (fn) => { fn(); force((x) => x + 1); };

  useEffect(() => {
    let last = performance.now();
    const h = setInterval(() => {
      const t = performance.now(), dt = Math.min(250, t - last); last = t;
      if (S.playing) step(S, dt * S.speed);
      force((x) => x + 1);
    }, 50);
    return () => clearInterval(h);
  }, []);

  const e = S.eng;
  const tabs: [Tab, string][] = [["flow", "Live flow"], ["storage", "Storage layer"], ["engine", "Engine"], ["queues", "Queues & consumers"], ["pg", "PostgreSQL · PGMQ"], ["redis", "Redis"], ["telemetry", "Telemetry & ticks"]];
  const p: P = { S, act };

  return (
    <div className="h-screen flex flex-col bg-black text-neutral-200 text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-neutral-800 px-4 py-2">
        <div className="font-semibold tracking-tight">Pulsar <span className="text-neutral-500 font-normal">· engine playground</span></div>
        <Chip tone={e.status === "running" ? "ok" : e.status === "stopped" ? "err" : "warn"}>{e.cfg.runtime} · inv #{e.invocation} · {e.status}</Chip>
        <Chip tone={S.redis ? "ok" : undefined}>{S.redis ? "Postgres + Redis" : "Postgres only"}</Chip>
        <Chip>{(S.doneTimes.length / 5).toFixed(1)} jobs/s</Chip>
        <div className="ml-auto flex items-center gap-2">
          <Btn tone={S.playing ? undefined : "primary"} onClick={() => act(() => { S.playing = !S.playing; })}>{S.playing ? "Pause" : "Play"}</Btn>
          {[0.5, 1, 2, 4].map((s) => <Btn key={s} active={S.speed === s} onClick={() => act(() => { S.speed = s; })}>{s}×</Btn>)}
        </div>
      </header>
      <div className="flex flex-1 min-h-0">
        <nav className="w-48 shrink-0 border-r border-neutral-800 p-2 space-y-1 overflow-y-auto hidden md:block">
          {tabs.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={cx("w-full text-left px-3 py-2 rounded text-xs border", tab === k ? "border-lime-500 text-lime-300 bg-neutral-950" : "border-transparent text-neutral-400 hover:text-neutral-100")}>{l}</button>
          ))}
        </nav>
        <main className="flex-1 min-w-0 overflow-y-auto p-4">
          <div className="md:hidden flex flex-wrap gap-1 mb-3">
            {tabs.map(([k, l]) => <Btn key={k} active={tab === k} onClick={() => setTab(k)}>{l}</Btn>)}
          </div>
          {tab === "flow" && <FlowTab {...p} sel={sel} setSel={setSel} />}
          {tab === "storage" && <StorageTab {...p} />}
          {tab === "engine" && <EngineTab {...p} />}
          {tab === "queues" && <QueuesTab {...p} sel={sel} setSel={setSel} />}
          {tab === "pg" && <PgTab {...p} sel={sel} setSel={setSel} />}
          {tab === "redis" && <RedisTab {...p} />}
          {tab === "telemetry" && <TelemetryTab {...p} sel={sel} setSel={setSel} />}
        </main>
      </div>
    </div>
  );
}