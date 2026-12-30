// T-247.1: how long each step of a write gesture of the human takes, kept on this machine for the measure tool (docs/reading.md,
// « Measuring a write »). The file holds gesture names and numbers, nothing else: no ticket text, no answer, no comment, and no
// host name. A gesture is one of the engine's own action names (a closed shape), a step is one of STAGES, a duration is a whole
// number of milliseconds between 0 and MAX_MS; anything else is dropped, on writing and on reading.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The steps, in the order a gesture goes through them: the read before, the write, the Pilot's wake, the read after, the moment the button un-greys (the screen's own). */
export const STAGES = ["before", "write", "wake", "after", "release"] as const;
export type Stage = (typeof STAGES)[number];
/** The last runs kept per gesture. */
export const KEEP_RUNS = 20;
/** The most gestures kept (a closed set in practice: the engine's write actions). */
export const KEEP_GESTURES = 40;
/** A duration above this is not a duration of a gesture: it is dropped. */
export const MAX_MS = 600_000;
export const FILE = "gesture-times.json";

/** One run of a gesture: its steps, in the order they happened. */
export type Run = [Stage, number][];
export type Times = Record<string, Run[]>;

const NAME = /^[a-z]{1,16}(\.[A-Za-z-]{1,24}){1,2}$/;

export const gestureName = (x: unknown): x is string => typeof x === "string" && NAME.test(x);
const duration = (x: unknown): number | null => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= MAX_MS ? Math.round(x) : null;

/** What a file said, cleaned: only what has the shape; a value that is not a number is ignored. */
export function clean(raw: unknown): Times {
  const out: Times = {};
  const g = typeof raw === "object" && raw !== null ? (raw as { gestures?: unknown }).gestures : undefined;
  if (typeof g !== "object" || g === null || Array.isArray(g)) return out;
  for (const [name, runs] of Object.entries(g).slice(0, KEEP_GESTURES)) {
    if (!gestureName(name) || !Array.isArray(runs)) continue;
    const kept: Run[] = [];
    for (const run of runs.slice(-KEEP_RUNS)) {
      if (!Array.isArray(run)) continue;
      const steps: Run = [];
      for (const step of run.slice(0, STAGES.length)) {
        if (!Array.isArray(step)) continue;
        const [stage, ms] = step as unknown[];
        const d = duration(ms);
        if (typeof stage === "string" && (STAGES as readonly string[]).includes(stage) && d !== null) steps.push([stage as Stage, d]);
      }
      if (steps.length > 0) kept.push(steps);
    }
    if (kept.length > 0) out[name] = kept;
  }
  return out;
}

export function readTimes(home: string): Times {
  try { return clean(JSON.parse(readFileSync(join(home, FILE), "utf8"))); } catch { return {}; }
}

/** Written in one gesture (a temporary file renamed), mode 0600. Never throws: a measure that cannot be kept is no failure of the gesture. */
function writeTimes(home: string, times: Times): void {
  try {
    const path = join(home, FILE);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, gestures: times }) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch { /* nothing kept */ }
}

/** Keeps one finished run of `gesture`, bounded. */
function keep(home: string, gesture: string, run: Run, mergeRelease = false): void {
  if (!gestureName(gesture)) return;
  const times = readTimes(home);
  const runs = times[gesture] ?? [];
  const last = runs.at(-1);
  if (mergeRelease && last !== undefined && !last.some(([s]) => s === "release")) last.push(...run);
  else runs.push(run);
  times[gesture] = runs.slice(-KEEP_RUNS);
  writeTimes(home, times);
}

/** The step the screen timed: the button grey from the click to its release, given by the screen as a bounded number. It joins the last run of that gesture. */
export function recordRelease(home: string, gesture: unknown, ms: unknown): void {
  const d = duration(ms);
  if (!gestureName(gesture) || d === null) return;
  keep(home, gesture, [["release", d]], true);
}

/** The steps of one run of a gesture, timed with the clock it is given (the tests give one that is instant). */
export class GestureRun {
  private readonly steps: Run = [];
  private readonly home: string;
  private readonly gesture: string;
  private readonly now: () => number;
  constructor(home: string, gesture: string, now: () => number) { this.home = home; this.gesture = gesture; this.now = now; }
  /** Times `fn` under `stage`, whatever it does (a refusal is a step too). */
  async time<T>(stage: Stage, fn: () => Promise<T>): Promise<T> {
    const t = this.now();
    try { return await fn(); } finally { this.add(stage, this.now() - t); }
  }
  add(stage: Stage, ms: number): void {
    const d = duration(ms);
    if (d !== null) this.steps.push([stage, d]);
  }
  /** Keeps the run; the steps that were not reached are not there. */
  finish(): void {
    if (this.steps.length > 0) keep(this.home, this.gesture, this.steps);
  }
}

export type StageStats = { n: number; median: number; max: number };
export type WriteSummary = Record<string, { runs: number; stages: Partial<Record<Stage, StageStats>> }>;

/** Per gesture and per step, over the kept runs: how many, the median and the largest. A pure reading of what was kept. */
export function summarise(times: Times): WriteSummary {
  const out: WriteSummary = {};
  for (const [name, runs] of Object.entries(times)) {
    const stages: Partial<Record<Stage, StageStats>> = {};
    for (const stage of STAGES) {
      const v = runs.flatMap((r) => r.filter(([s]) => s === stage).map(([, ms]) => ms)).sort((a, b) => a - b);
      if (v.length === 0) continue;
      const mid = v.length >> 1;
      stages[stage] = { n: v.length, median: v.length % 2 ? v[mid]! : Math.round((v[mid - 1]! + v[mid]!) / 2), max: v.at(-1)! };
    }
    out[name] = { runs: runs.length, stages };
  }
  return out;
}
