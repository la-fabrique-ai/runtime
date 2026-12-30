// T-241.3 — CRITICAL FILE (workstation/README.md): the state a long command leaves on this machine, so that any engine, window or reopened console reads the same run (`forge update` of a host,
// later `forge install`). One folder per host, the one of `last-update.json` (`hostDir`, mode 0700):
//   run.json         the state of the last run (mode 0600, written in one gesture: a neighbouring file, then a rename; never read half written)
//   run-steps.log    the file the command writes its steps in (`--steps-file`; shared/src/steps/steps-file.ts): the only way the steps are known, never the command's free text
//   run-output.log   what the command prints, as it prints it (its stdout and stderr are this file; it is cut back to its end past a size)
//   run.lock/        a folder made to start a run (mkdir is exclusive): a double click starts one
// What the command prints is text of the host and of agents. It is read from its end, cleaned (control characters, escape sequences, a line that looks like a secret withheld), bounded in lines
// and in line length, and only ever rendered as text. The state file holds the cleaned text, cleaned again on reading. A `running` state whose process is gone reads `interrupted`
// (or `done`/`failed` when the steps and the command's own file say how it ended): never `running` for ever.
import { chmodSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readSteps, type StepsRead } from "../../../shared/src/steps/steps-file.ts";
import { RUN_BOUNDS, RUN_KINDS, RUN_STATES, type RunKind, type RunState } from "../../../shared/src/console-engine/host-run.ts";
import { cleanLine, readLastUpdate } from "../../src/services/host/last-update.ts";
import { hostDir, loadHosts, validHostName } from "../../src/services/host/state.ts";
import type { HostRun } from "./contract.ts";

const COMMIT = /^[0-9a-f]{7,64}$/;

export type RunPaths = { dir: string; state: string; steps: string; output: string; lock: string };
export function runPaths(host: string): RunPaths {
  const dir = hostDir(host);
  return { dir, state: join(dir, "run.json"), steps: join(dir, "run-steps.log"), output: join(dir, "run-output.log"), lock: join(dir, "run.lock") };
}

/** What the file holds. `pid`: the command's process (also its group); null between the state being written and the process starting. `launcher`: the engine that started it. */
export type RunRecord = {
  v: 1; host: string; kind: RunKind; state: RunState; startedAt: string; endedAt?: string; pid: number | null; launcher: number;
  from?: string; to?: string; exit?: number; failedStep?: string;
  steps: HostRun["steps"]; stepsKnown: boolean; output: string[]; cut: boolean;
};

export type RunDeps = { now: () => Date; alive: (pid: number) => boolean };
export const REAL: RunDeps = {
  now: () => new Date(),
  alive: (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } },
};

// ── cleaning ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The end of a text of the command, as lines: split on every line end (a progress bar's carriage return too), the last ones kept, each cleaned and bounded. */
export function cleanLines(text: string): string[] {
  const raw = text.split(/\r\n|\r|\n/);
  while (raw.length > 0 && raw[raw.length - 1]!.trim() === "") raw.pop();
  // A line is cut before it is cleaned: a giant line costs nothing, and an escape sequence cut in two is only text.
  return raw.slice(-(RUN_BOUNDS.outputLines * 2)).map((l) => cleanLine(l.slice(0, RUN_BOUNDS.lineChars * 4), RUN_BOUNDS.lineChars)).slice(-RUN_BOUNDS.outputLines);
}

/** The end of the output file (at most `tailBytes`); the file itself is cut back to its end when it passes `fileBytes`. `cut`: more came before what is given. */
export function readOutput(path: string): { lines: string[]; cut: boolean } {
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return { lines: [], cut: false }; }
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, RUN_BOUNDS.tailBytes);
    const buffer = Buffer.alloc(length);
    let got = 0;
    while (got < length) { const n = readSync(fd, buffer, got, length - got, size - length + got); if (n <= 0) break; got += n; }
    let text = buffer.subarray(0, got).toString("utf8");
    const cut = size > length;
    if (cut) text = text.slice(text.indexOf("\n") + 1); // the first line is a part of one
    if (size > RUN_BOUNDS.fileBytes) {
      // The command writes in append mode: what it writes next lands after the end. The tail is put back first (a write in that instant lands before it: lines in a different order, never lost).
      try { truncateSync(path, 0); writeFileSync(path, buffer.subarray(0, got), { flag: "a" }); } catch { /* the next reading cuts it */ }
    }
    return { lines: cleanLines(text), cut };
  } finally { closeSync(fd); }
}

/** What the command announced of its steps: read from its end-bounded file; a file that cannot be read, or holds a line that is no step, says `stepsKnown: false` (« étape inconnue »), and invents no step. */
export function readStepsFile(path: string, kind: RunKind): { read: StepsRead; known: boolean } {
  let text = "";
  let known = true;
  try {
    const st = statSync(path);
    if (!st.isFile()) throw new Error("not a file");
    const fd = openSync(path, "r");
    try {
      const buffer = Buffer.alloc(Math.min(st.size, RUN_BOUNDS.stepsBytes));
      const n = readSync(fd, buffer, 0, buffer.length, 0);
      text = buffer.subarray(0, n).toString("utf8");
      if (st.size > RUN_BOUNDS.stepsBytes) known = false;
    } finally { closeSync(fd); }
  } catch { known = false; }
  const read = readSteps(text, kind);
  return { read, known: known && read.rejected === 0 };
}

// ── the state file ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const iso = (v: unknown): string | undefined => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined);
const int = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < 2 ** 31 ? v : undefined);
const STEP_STATUS = ["pending", "running", "done", "failed"] as const;

/** What a file said, checked field by field and cleaned again; null when it is not a state of this host. */
export function cleanRecord(raw: unknown, host: string): RunRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const startedAt = iso(o.startedAt);
  if (o.v !== 1 || o.host !== host || startedAt === undefined || !(RUN_KINDS as readonly string[]).includes(o.kind as string) || !(RUN_STATES as readonly string[]).includes(o.state as string)) return null;
  const launcher = int(o.launcher);
  if (launcher === undefined) return null;
  const pid = o.pid === null ? null : int(o.pid) ?? null;
  const steps = (Array.isArray(o.steps) ? o.steps : []).slice(0, 20).flatMap((s: unknown) => {
    const x = s as { id?: unknown; status?: unknown } | null;
    return typeof x?.id === "string" && /^[a-z][a-z-]{0,31}$/.test(x.id) && (STEP_STATUS as readonly string[]).includes(x.status as string) ? [{ id: x.id, status: x.status as HostRun["steps"][number]["status"] }] : [];
  });
  const endedAt = iso(o.endedAt), exit = int(o.exit);
  const from = typeof o.from === "string" && COMMIT.test(o.from) ? o.from : undefined, to = typeof o.to === "string" && COMMIT.test(o.to) ? o.to : undefined;
  const failedStep = typeof o.failedStep === "string" && /^[a-z][a-z-]{0,31}$/.test(o.failedStep) ? o.failedStep : undefined;
  return {
    v: 1, host, kind: o.kind as RunKind, state: o.state as RunState, startedAt, pid, launcher, steps, stepsKnown: o.stepsKnown === true,
    output: cleanLines(Array.isArray(o.output) ? o.output.filter((l): l is string => typeof l === "string").join("\n") : ""), cut: o.cut === true,
    ...(endedAt ? { endedAt } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(exit !== undefined ? { exit } : {}), ...(failedStep ? { failedStep } : {}),
  };
}

export function readRecord(host: string): RunRecord | null {
  if (!validHostName(host)) return null;
  try { return cleanRecord(JSON.parse(readFileSync(runPaths(host).state, "utf8")), host); } catch { return null; }
}

/** One gesture: the neighbouring file, then the rename. The folder is 0700 and the file 0600 whatever the umask. */
export function writeRecord(record: RunRecord): void {
  const p = runPaths(record.host);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  chmodSync(p.dir, 0o700);
  const tmp = `${p.state}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(record) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, p.state);
}

// ── liveness and the end of a run ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Whether the run still goes on: its process exists (or, for the instants before it is known, the engine that is starting it does), and it is not older than a day's work could be. */
export function isRunning(r: RunRecord, deps: RunDeps = REAL): boolean {
  if (r.state !== "running") return false;
  const age = deps.now().getTime() - Date.parse(r.startedAt);
  if (age > RUN_BOUNDS.maxAgeMs || age < -60_000) return false;
  return r.pid === null ? age <= RUN_BOUNDS.launchWindowMs && deps.alive(r.launcher) : deps.alive(r.pid);
}

const short = (c: string | undefined): string | undefined => (c !== undefined && COMMIT.test(c) ? c.slice(0, 7) : undefined);

/** The commit the host runs, as this machine's inventory says. */
export const deployedOf = (host: string): string | undefined => short(loadHosts().find((h) => h.name === host)?.deployed);

/** What a run that is over became: the steps say a step failed; or every step of an update is done and `forge update` left its file after the start; else it was cut short. */
function endOf(r: RunRecord, steps: { read: StepsRead; known: boolean }): { state: RunState; failedStep?: string; to?: string } {
  const failed = steps.read.steps.find((s) => s.status === "failed");
  const left = r.kind === "update" ? readLastUpdate(r.host) : null;
  const to = left !== null && Date.parse(left.at) >= Date.parse(r.startedAt) ? short(left.to) : undefined;
  if (failed !== undefined) return { state: "failed", failedStep: failed.id };
  if (r.kind === "update" && to !== undefined && steps.read.steps.every((s) => s.status === "done")) return { state: "done", to };
  return { state: "interrupted" };
}

/**
 * The end of the run that started at `startedAt`, written once it is over. Called by the engine that started it when the process exits (it knows the exit code), and by any reader that finds the
 * process gone (it does not). A run already ended only takes the exit code. Files the command wrote are read one last time, then removed: the state keeps their cleaned content.
 */
export function finish(host: string, startedAt: string, how: { exit?: number; signal?: boolean }, deps: RunDeps = REAL): RunRecord | null {
  const r = readRecord(host);
  if (r === null || r.startedAt !== startedAt) return null;
  const p = runPaths(host);
  let next: RunRecord;
  if (r.state === "running") {
    const steps = readStepsFile(p.steps, r.kind);
    const out = readOutput(p.output);
    const seen = how.exit !== undefined || how.signal === true; // the engine that started it saw it end
    const derived = endOf(r, steps);
    const state: RunState = how.exit !== undefined ? (how.exit === 0 ? "done" : "failed") : how.signal === true ? "interrupted" : derived.state;
    const failedStep = state !== "failed" ? undefined : derived.failedStep ?? steps.read.current ?? undefined;
    const to = state === "done" ? derived.to ?? deployedOf(host) : undefined;
    next = { ...r, state, steps: steps.read.steps, stepsKnown: steps.known, output: out.lines, cut: out.cut,
      ...(seen ? { endedAt: deps.now().toISOString() } : {}), ...(how.exit !== undefined ? { exit: how.exit } : {}), ...(failedStep ? { failedStep } : {}), ...(to ? { to } : {}) };
  } else if (how.exit !== undefined && r.exit === undefined) {
    next = { ...r, exit: how.exit, state: how.exit === 0 ? "done" : "failed" };
  } else return r;
  writeRecord(next);
  for (const f of [p.steps, p.output]) { try { unlinkSync(f); } catch { /* already gone */ } }
  return next;
}

/** The run of a host as a screen reads it: a run that is over as the state file keeps it; one that goes on with its steps and output read now; one whose process is gone, ended first. */
export function viewRun(host: string, deps: RunDeps = REAL): HostRun | null {
  let r = readRecord(host);
  if (r === null) return null;
  if (r.state === "running" && !isRunning(r, deps)) r = finish(host, r.startedAt, {}, deps) ?? r;
  const p = runPaths(host);
  const live = r.state === "running";
  const steps = live ? readStepsFile(p.steps, r.kind) : null;
  const out = live ? readOutput(p.output) : null;
  const list = steps !== null ? steps.read.steps : r.steps;
  const from = r.from;
  return {
    kind: r.kind, state: r.state, startedAt: r.startedAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}),
    ...(from ? { from } : {}), ...(r.to ? { to: r.to } : {}), ...(r.exit !== undefined ? { exit: r.exit } : {}),
    steps: list, current: steps !== null ? steps.read.current : null, ...(r.failedStep ? { failedStep: r.failedStep } : {}),
    stepsKnown: steps !== null ? steps.known : r.stepsKnown, output: out !== null ? out.lines : r.output, cut: out !== null ? out.cut : r.cut,
  };
}

/** Starting a run is decided one at a time: `run.lock` is made exclusively (a folder; mkdir fails if it is there) and removed when the state is written. A lock whose engine is gone does not stop anyone. */
export function takeStartLock(host: string, deps: RunDeps = REAL): (() => void) | null {
  const p = runPaths(host);
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  chmodSync(p.dir, 0o700);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(p.lock, { mode: 0o700 });
      writeFileSync(join(p.lock, "pid"), String(process.pid), { mode: 0o600 });
      return () => { try { rmSync(p.lock, { recursive: true, force: true }); } catch { /* left for the next start to see as stale */ } };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let owner = NaN;
      try { owner = Number(readFileSync(join(p.lock, "pid"), "utf8")); } catch { /* being written */ }
      if (Number.isInteger(owner) && owner > 0 && !deps.alive(owner)) { try { rmSync(p.lock, { recursive: true, force: true }); } catch { /* another start did */ } continue; }
      return null;
    }
  }
  return null;
}

