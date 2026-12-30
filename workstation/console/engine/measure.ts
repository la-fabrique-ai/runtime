// The console's reading budget, measured (T-54.4; budget and method: docs/reading.md, « The reading budget »).
// Run from your machine against your own host: `workstation/console/measure.sh <host-alias> [--ticket <id>] [--rounds <n>] [--rest <seconds>] [--json]`.
//
// It plays the console's two ways to read, with the engine's own code and a real host:
//   cold: one program per action (`engine.sh <action> <json>`), the way a console that could not keep its engine reads;
//   hot:  the engine that stays open (`engine.sh serve <dir>`) spoken to through files, the way the console reads. The
//         first read after it started is said apart (it pays the session and the first answers), the rest is the hot figure.
// For each: the page of a ticket (`issues.show`: one `ticket.read` and one `status`, what opening the page reads) and the
// list (`issues.list`). Then, at rest, the programs the host started in a minute.
//
// What it writes: files in a temporary folder of this machine (the engine's spool and home), removed at the end. On the
// host it only reads: the same read verbs the console sends, and, for the rest figure, `/proc/stat`. It never sends a gesture.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createContext } from "../../../shared/src/system/context.ts";
import { callHost } from "../../src/services/host/rpc-client.ts";
import { closeSession } from "../../src/services/host/rpc-session.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { readTimes, summarise, type WriteSummary } from "./gesture-times.ts";
import { FILES, parseAlive, parsePid, reqFile, resFile } from "./spool.ts";

/** The budget: a ticket read and its page, hot, from a machine against a remote host (docs/reading.md). */
export const BUDGET_MS = 300;
const POLL_MS = 30; // the screen's own polling of an answer (LINK.pollMs in screen/main.ts)
const ENGINE = join(import.meta.dirname, "..", "engine.sh");
const ID = /^[A-Za-z0-9._-]{1,64}$/;
const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;

export type Options = { host: string; ticket: string | null; rounds: number; rest: number; json: boolean };

export function parseArgs(argv: string[]): Options | string {
  const usage = "usage: measure.sh <host-alias> [--ticket <id>] [--rounds <n>] [--rest <seconds>] [--json]";
  const o: Options = { host: "", ticket: null, rounds: 5, rest: 60, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string | undefined => argv[++i];
    if (a === "--json") o.json = true;
    else if (a === "--ticket") { const v = value(); if (v === undefined || !TICKET.test(v)) return `--ticket takes a ticket id\n${usage}`; o.ticket = v; }
    else if (a === "--rounds") { const n = Number(value()); if (!Number.isInteger(n) || n < 1 || n > 50) return `--rounds takes 1 to 50\n${usage}`; o.rounds = n; }
    else if (a === "--rest") { const n = Number(value()); if (!Number.isInteger(n) || n < 0 || (n > 0 && n < 10) || n > 600) return `--rest takes 0 (skip) or 10 to 600 seconds\n${usage}`; o.rest = n; }
    else if (!a.startsWith("-") && o.host === "") o.host = a;
    else return usage;
  }
  if (!ID.test(o.host)) return usage;
  return o;
}

export type Stats = { n: number; min: number; median: number; max: number };
export function stats(ms: number[]): Stats {
  const s = [...ms].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return { n: s.length, min: s[0]!, median: s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2, max: s.at(-1)! };
}

/** Programs started per minute from two counts of `/proc/stat`'s `processes` line, less what the counting itself starts. */
export function perMinute(counted: number, over: number, floor: number, floorOver: number): number {
  const own = floor * (over / floorOver);
  return Math.max(0, Math.round(((counted - own) * 60) / over));
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const text = (path: string): string | null => { try { return readFileSync(path, "utf8"); } catch { return null; } };

type Reply = { error?: { code: string; message: string } } & Record<string, unknown>;

/** One program per action. The payload goes in a private file named `@<file>` (the engine reads it once and removes it), never in an argument. */
export function oneShot(env: NodeJS.ProcessEnv, action: string, payload: object): Promise<{ ms: number; reply: Reply | null }> {
  const t = performance.now();
  const dir = mkdtempSync(join(tmpdir(), "forge-measure-req-")); // mode 700
  const file = join(dir, "request.json");
  writeFileSync(file, JSON.stringify(payload), { mode: 0o600 });
  return new Promise((resolve) => {
    const p = spawn("sh", [ENGINE, action, `@${file}`], { env, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    p.on("close", () => {
      const ms = performance.now() - t;
      rmSync(dir, { recursive: true, force: true });
      try { resolve({ ms, reply: JSON.parse(out.trim().split("\n").at(-1) ?? "") as Reply }); } catch { resolve({ ms, reply: null }); }
    });
  });
}

class Spool {
  token = "";
  private n = 0;
  readonly dir: string;
  constructor(dir: string) { this.dir = dir; }
  async waitUp(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const alive = parseAlive(text(join(this.dir, FILES.alive)) ?? "");
      if (alive !== null && Date.now() - alive.at < 7000) { this.token = alive.token; return; }
      await sleep(50);
    }
    throw new Error(`the engine did not start (see ${join(this.dir, FILES.log)})`);
  }
  async ask(action: string, payload: object): Promise<{ ms: number; reply: Reply | null }> {
    const id = `m${process.pid}-${++this.n}`;
    const t = performance.now();
    writeFileSync(join(this.dir, reqFile(id)), JSON.stringify({ v: 1, id, engine: this.token, action, payload }), { mode: 0o600 });
    for (;;) {
      const res = text(join(this.dir, resFile(id)));
      if (res !== null) {
        const ms = performance.now() - t;
        try { return { ms, reply: (JSON.parse(res) as { reply: Reply }).reply }; } catch { return { ms, reply: null }; }
      }
      if (performance.now() - t > 120_000) return { ms: performance.now() - t, reply: null };
      await sleep(POLL_MS);
    }
  }
  stop(): void {
    const pid = parsePid(text(join(this.dir, FILES.pid)) ?? "")?.pid;
    if (pid !== undefined) try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
  }
}

/** Programs the host started in `seconds`, read from `/proc/stat` on one connection (it writes nothing there). */
function hostForks(host: string, seconds: number): number | null {
  const script = `a=$(awk '/^processes/{print $2}' /proc/stat); sleep ${seconds}; b=$(awk '/^processes/{print $2}' /proc/stat); echo $((b-a))`;
  const r = spawnSync("ssh", ["-o", "BatchMode=yes", "--", host, script], { encoding: "utf8", timeout: (seconds + 30) * 1000 });
  const n = Number(r.stdout.trim().split("\n").at(-1));
  return r.status === 0 && Number.isInteger(n) ? n : null;
}

/** The host's load per core, to say when the rest figure is drowned by other work (every program counts, forge's or not). */
function hostLoad(host: string): number | null {
  const r = spawnSync("ssh", ["-o", "BatchMode=yes", "--", host, "awk '{print $1}' /proc/loadavg; nproc"], { encoding: "utf8", timeout: 30_000 });
  const [load, cores] = r.stdout.trim().split("\n").map(Number);
  return r.status === 0 && load !== undefined && cores ? Math.round((load / cores) * 100) / 100 : null;
}

/** What a `ctx.exec` the split sees is: only `own` is a read that left the session (an `ssh … -- <command>` of its own). */
export type ExecKind = "own" | "sshCheck" | "agentList" | "other";
export type ExecCounts = Record<ExecKind, number>;

/**
 * `passGate` runs `ssh -O check <host>` each time a session opens and `ssh-add -L` when it asks the agent; neither carries a
 * read. A read on its own program is remoteExec's `ssh -o BatchMode=yes … <host> -- <command>`. Anything else (opening or
 * closing the shared connection) is counted as `other`.
 */
export function classifyExec(argv: string[]): ExecKind {
  if (argv[0] === "ssh-add" && argv.includes("-L")) return "agentList";
  if (argv[0] !== "ssh") return "other";
  const o = argv.indexOf("-O");
  if (o >= 0) return argv[o + 1] === "check" ? "sshCheck" : "other";
  return argv.includes("--") ? "own" : "other";
}

/**
 * Each verb the page reads, alone, over one kept session (the engine's own client, rpc-client.ts + rpc-session.ts), with the
 * sessions this opened and the requests that fell back to a program of their own counted. `hello` runs no program on the host
 * but the protocol's own: it is the floor of a read (ssh + the session's line), what the rest of a read is the host's work.
 */
export async function split(host: string, ticket: string, rounds: number): Promise<Record<string, unknown> | string> {
  const known = loadHosts().find((h) => h.name === host);
  if (!known) return `${host} is not in this checkout's hosts.json (forge hosts)`;
  const base = createContext();
  let sessions = 0;
  const execs: ExecCounts = { own: 0, sshCheck: 0, agentList: 0, other: 0 };
  const ctx = { ...base, stream: base.stream && ((argv: string[], on: Parameters<NonNullable<typeof base.stream>>[1]) => { sessions++; return base.stream!(argv, on); }), exec: (...a: Parameters<typeof base.exec>) => { execs[classifyExec(a[0])]++; return base.exec(...a); } };
  closeSession(host);
  const time = async (fn: () => Promise<{ ok: boolean }>): Promise<number | null> => { const t = performance.now(); const r = await fn(); return r.ok ? performance.now() - t : null; };
  const opening = await time(() => callHost(ctx, known, "hello", {}));
  const rows: Record<string, number[]> = { hello: [], "ticket.read": [], status: [], "tickets.list": [], "page (ticket.read + status together)": [] };
  const verbs: [string, () => Promise<{ ok: boolean }>][] = [
    ["hello", () => callHost(ctx, known, "hello", {})],
    ["ticket.read", () => callHost(ctx, known, "ticket.read", { id: ticket })],
    ["status", () => callHost(ctx, known, "status", {})],
    ["tickets.list", () => callHost(ctx, known, "tickets.list", {})],
    ["page (ticket.read + status together)", async () => { const r = await Promise.all([callHost(ctx, known, "ticket.read", { id: ticket }), callHost(ctx, known, "status", {})]); return { ok: r.every((x) => x.ok) }; }],
  ];
  const failed: string[] = [];
  for (let i = 0; i < rounds; i++) {
    for (const [name, fn] of verbs) { const ms = await time(fn); if (ms === null) failed.push(name); else rows[name]!.push(ms); }
  }
  closeSession(host);
  const requests = rounds * 6 + 1; // the opening hello, then per round: hello, ticket.read, status, tickets.list, and the page (two)
  return {
    sessionOpenAndFirstReadMs: opening === null ? null : Math.round(opening),
    verbs: Object.fromEntries(Object.entries(rows).filter(([, v]) => v.length > 0).map(([k, v]) => [k, stats(v)])),
    failed: [...new Set(failed)],
    sessionsOpened: sessions, requestsOnAProgramOfTheirOwn: execs.own, sshChecks: execs.sshCheck, agentListings: execs.agentList, otherPrograms: execs.other, requestsSent: requests,
  };
}

export async function measure(o: Options, say: (line: string) => void): Promise<Record<string, unknown> | string> {
  if (spawnSync("ssh", ["-o", "BatchMode=yes", "--", o.host, "true"], { timeout: 30_000 }).status !== 0) return `ssh ${o.host} true failed: the alias must connect without a question (open the shared connection first: forge connection open)`;
  const work = mkdtempSync(join(tmpdir(), "forge-measure-"));
  const dir = join(work, "spool");
  // A home of its own: this run keeps nothing in the console's own folder.
  const env = { ...process.env, FORGE_CONSOLE_HOME: join(work, "home"), NODE_NO_WARNINGS: "1" };
  const spool = new Spool(dir);
  try {
    let ticket = o.ticket;
    const list = (): Promise<{ ms: number; reply: Reply | null }> => oneShot(env, "issues.list", { host: o.host });
    say("cold: one program per read");
    const firstList = await list();
    if (firstList.reply === null || firstList.reply.error) return `the list could not be read from ${o.host}: ${firstList.reply?.error?.message ?? "no answer"}`;
    if (ticket === null) {
      const first = ((firstList.reply as { data?: { key?: string }[] }).data ?? [])[0]?.key;
      if (typeof first !== "string") return `${o.host} has no ticket to read: pass --ticket <id>`;
      ticket = first;
    }
    const page = () => oneShot(env, "issues.show", { key: ticket, host: o.host });
    const coldPage: number[] = [], coldList: number[] = [firstList.ms];
    for (let i = 0; i < o.rounds; i++) {
      const p = await page();
      if (p.reply === null || p.reply.error) return `ticket ${ticket} could not be read from ${o.host}: ${p.reply?.error?.message ?? "no answer"}`;
      coldPage.push(p.ms);
      if (i > 0) coldList.push((await list()).ms);
    }

    say("hot: the engine that stays open");
    const server = spawnSync("sh", [ENGINE, "serve", dir], { env, encoding: "utf8", timeout: 30_000 });
    if (server.status !== 0) return "the engine could not be started";
    await spool.waitUp();
    const hotPage: number[] = [], hotList: number[] = [];
    const firstPage = await spool.ask("issues.show", { key: ticket, host: o.host });
    if (firstPage.reply === null || firstPage.reply.error) return `ticket ${ticket} could not be read through the engine: ${firstPage.reply?.error?.message ?? "no answer"}`;
    const firstHotList = await spool.ask("issues.list", { host: o.host });
    for (let i = 0; i < o.rounds; i++) {
      hotPage.push((await spool.ask("issues.show", { key: ticket, host: o.host })).ms);
      hotList.push((await spool.ask("issues.list", { host: o.host })).ms);
    }

    say("split: each verb alone over one kept session");
    const parts = await split(o.host, ticket, o.rounds);
    let rest: number | null = null, load: number | null = null;
    if (o.rest > 0) {
      say(`rest: counting the programs the host starts in ${o.rest} s (leave the console open on a ticket page; close the other readers)`);
      const floor = hostForks(o.host, 1);
      const counted = hostForks(o.host, o.rest);
      if (floor !== null && counted !== null) rest = perMinute(counted, o.rest, floor, 1);
      load = hostLoad(o.host);
    }
    const hot = stats(hotPage);
    return {
      host: o.host, ticket, rounds: o.rounds, budgetMs: BUDGET_MS,
      coldPage: stats(coldPage), coldList: stats(coldList),
      firstHotPage: Math.round(firstPage.ms), firstHotList: Math.round(firstHotList.ms),
      hotPage: hot, hotList: stats(hotList),
      withinBudget: hot.median <= BUDGET_MS,
      split: parts, programsPerMinuteAtRest: rest, hostLoadPerCore: load,
    };
  } finally {
    spool.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

const row = (name: string, s: Stats) => `${name.padEnd(28)} median ${String(Math.round(s.median)).padStart(5)} ms   min ${String(Math.round(s.min)).padStart(5)}   max ${String(Math.round(s.max)).padStart(5)}   (${s.n} reads)`;

function splitLines(v: unknown): string[] {
  if (typeof v === "string") return [`split: ${v}`];
  const p = v as { sessionOpenAndFirstReadMs: number | null; verbs: Record<string, Stats>; failed: string[]; sessionsOpened: number; requestsOnAProgramOfTheirOwn: number; sshChecks: number; agentListings: number; otherPrograms: number; requestsSent: number };
  return [
    `split, over one kept session (hello runs nothing on the host: it is the floor, the rest of a read is the host's work):`,
    `${"  session open + first hello".padEnd(36)} ${p.sessionOpenAndFirstReadMs ?? "failed"} ms`,
    ...Object.entries(p.verbs).map(([k, s]) => `  ${k.padEnd(34)} median ${String(Math.round(s.median)).padStart(5)} ms   min ${String(Math.round(s.min)).padStart(5)}   max ${String(Math.round(s.max)).padStart(5)}`),
    ...splitCountLines(p),
  ];
}

/** The lines that say what the split's counts mean (the « expected 0 » is only a read that left the session). */
export function splitCountLines(p: { sessionsOpened: number; requestsOnAProgramOfTheirOwn: number; sshChecks?: number; agentListings?: number; otherPrograms?: number; failed: string[] }): string[] {
  return [
    `  sessions opened: ${p.sessionsOpened} (expected 1); reads that left the session for an ssh program of their own: ${p.requestsOnAProgramOfTheirOwn} (expected 0)${p.failed.length > 0 ? `; failed: ${p.failed.join(", ")}` : ""}`,
    `  not reads, counted apart: ssh -O check ${p.sshChecks ?? 0} (one each time a session opens), ssh-add -L ${p.agentListings ?? 0} (the agent asked for a gesture), other connection programs ${p.otherPrograms ?? 0}`,
  ];
}

export function render(r: Record<string, unknown>): string {
  const s = (k: string) => r[k] as Stats;
  return [
    `host ${String(r.host)}, ticket ${String(r.ticket)}, ${String(r.rounds)} rounds`,
    row("page, cold (one program)", s("coldPage")),
    row("list, cold (one program)", s("coldList")),
    `${"first read, engine just open".padEnd(28)} page ${String(r.firstHotPage).padStart(5)} ms   list ${String(r.firstHotList).padStart(5)} ms`,
    row("page, hot (budget 300 ms)", s("hotPage")),
    row("list, hot", s("hotList")),
    `budget: the hot page is ${r.withinBudget ? "within" : "OVER"} ${BUDGET_MS} ms`,
    ...splitLines(r.split),
    `programs started on the host per minute at rest: ${r.programsPerMinuteAtRest === null ? "not measured" : String(r.programsPerMinuteAtRest)}`,
    ...(r.hostLoadPerCore === null || r.hostLoadPerCore === undefined ? [] : [`host load per core after the rest: ${String(r.hostLoadPerCore)}${(r.hostLoadPerCore as number) >= 0.5 ? " (busy: the figure above counts every program of the host, the executors' tests included, so it says nothing of the console; measure on a quiet host)" : ""}`]),
  ].join("\n");
}

/** The console's own folder, where the engine keeps what it measured of the gestures (the engine's own rule for it). */
const consoleHome = (): string => process.env.FORGE_CONSOLE_HOME ?? process.env.MISSION_CONTROL_HOME ?? join(homedir(), ".config", "agent-forge", "console");

const WRITE_HELP = {
  before: "the read before the write (the ticket and the team, to get the revision to send)",
  write: "the write: the host's own answer, its wake of the Pilot included",
  wake: "the wake this engine asks when the host did not tell the Pilot (pilot.start, then the write again)",
  after: "the read after the write (the ticket and the team, to give the page the new state)",
  release: "the screen's own: from the click to the moment the button un-greys",
};

/** The lines of the write measure: for each gesture the human made, each step's median over the last runs, in the order of a gesture. */
export function renderWrites(s: WriteSummary): string {
  const names = Object.keys(s).sort();
  if (names.length === 0) return "no write gesture measured yet: make one in the console (approve, answer, pause, comment, priority), then run this again";
  return [
    "write gestures, as the human made them (the last runs kept per gesture; nothing is sent by this tool):",
    ...names.flatMap((name) => [
      `  ${name} (${s[name]!.runs} runs)`,
      ...Object.entries(s[name]!.stages).map(([stage, st]) => `    ${stage.padEnd(8)} median ${String(st.median).padStart(6)} ms   max ${String(st.max).padStart(6)}   (${st.n})`),
    ]),
    "steps:",
    ...Object.entries(WRITE_HELP).map(([k, v]) => `  ${k.padEnd(8)} ${v}`),
  ].join("\n");
}

export async function main(args: string[]): Promise<void> {
  if (args[0] === "--writes") {
    const json = args.includes("--json");
    if (args.some((a) => a !== "--writes" && a !== "--json")) { console.error("usage: measure.sh --writes [--json]"); process.exitCode = 2; return; }
    const s = summarise(readTimes(consoleHome()));
    console.log(json ? JSON.stringify(s) : renderWrites(s));
    return;
  }
  const o = parseArgs(args);
  if (typeof o === "string") { console.error(o); process.exitCode = 2; return; }
  const result = await measure(o, (line) => { if (!o.json) console.error(line); });
  if (typeof result === "string") { console.error(result); process.exitCode = 1; return; }
  console.log(o.json ? JSON.stringify(result) : render(result));
}
