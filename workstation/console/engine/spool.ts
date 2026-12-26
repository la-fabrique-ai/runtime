// The files the screen and the engine that stays open talk through (T-54.2). Herdr's mods can run a program
// (`exec`, which returns when it exits) and read or write a file, nothing else: no pipe to a running program. So
// the screen starts a detached engine (`engine.sh serve <dir>`) and the two sides write files in one private folder:
//
//   req-<id>.json     the screen's request:  { v, id, engine, action, payload }  (`engine`: the token it is for)
//   run-<id>.json     the engine took it (the request file, renamed): from here a write may have happened
//   res-<id>.json     the engine's answer:  { v, id, reply }  (`reply`: what `engine.sh <action>` prints)
//   beat-<view>       a screen copy's heartbeat, rewritten every BEAT_MS: while one is fresh the console is open
//   engine.pid        { pid, token, at }: the engine that holds the folder (created whole, never replaced)
//   engine.alive      { token, at, code?, now? }: the engine's own heartbeat, rewritten every ALIVE_MS (`code`, `now`: code-stamp.ts)
//
// The old screen cannot import this file (a mod is one copy of screen/main.ts): it writes the same names and shapes,
// and tests/console-engine-link.test.ts runs both sides over one folder. Change one, change the other. The new console's screen is
// assembled: it reads the version, the names of a request and its answer, and two delays from shared/src/console-engine/files.ts, as this file does.

import { ALIVE_FILE, ALIVE_STALE_MS, BEAT_MS, V, reqFile, resFile } from "../../../shared/src/console-engine/files.ts";

export { ALIVE_STALE_MS, BEAT_MS, V, reqFile, resFile };
export const FILES = { pid: "engine.pid", alive: ALIVE_FILE, log: "engine.log" } as const;
/** The engine's mark in `ps`: what tells our engine from another program that took its pid. */
export const COMMAND_MARK = "cli.ts serve";

export const ALIVE_MS = 2_000;
/** No beat for this long: nobody is talking to the engine any more, it stops. */
export const IDLE_MS = 20_000;
/** A pid file younger than this belongs to an engine that is still starting. */
export const STARTUP_GRACE_MS = 8_000;
/** Answers nobody took and beats of closed consoles are cleaned after this (a mod cannot delete a file). */
export const KEEP_MS = 120_000;

/** How often an engine looks at the clone's code; one that finds its own older retires after RETIRE_AFTER_MS, once it has no request left. */
export const CODE_CHECK_MS = 10_000;
export const RETIRE_AFTER_MS = 6_000;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isId = (id: unknown): id is string => typeof id === "string" && ID.test(id);
export const runFile = (id: string) => `run-${id}.json`;
export const REQ_NAME = /^req-([A-Za-z0-9_-]{1,64})\.json$/;

export type Request = { v: 1; id: string; engine: string; action: string; payload: unknown };
export type Response = { v: 1; id: string; reply: unknown };
export type PidFile = { pid: number; token: string; at: number };
/** `code`: the stamp of the code the engine started with; `now`: the clone's stamp as the engine last looked (code-stamp.ts). */
export type Alive = { token: string; at: number; code?: string; now?: string };

const record = (text: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
};

/** A request file's content, if it is whole and its id is the one its name says; else null. */
export function parseRequest(name: string, text: string): Request | null {
  const named = REQ_NAME.exec(name)?.[1];
  const r = record(text);
  if (named === undefined || r === null || r.v !== V || r.id !== named) return null;
  if (typeof r.engine !== "string" || typeof r.action !== "string") return null;
  return { v: V, id: named, engine: r.engine, action: r.action, payload: r.payload ?? {} };
}

export function parsePid(text: string): PidFile | null {
  const r = record(text);
  if (r === null || !Number.isInteger(r.pid) || (r.pid as number) <= 0 || typeof r.token !== "string" || typeof r.at !== "number") return null;
  return { pid: r.pid as number, token: r.token, at: r.at };
}

export function parseAlive(text: string): Alive | null {
  const r = record(text);
  if (r === null || typeof r.token !== "string" || typeof r.at !== "number") return null;
  return { token: r.token, at: r.at, ...(typeof r.code === "string" ? { code: r.code } : {}), ...(typeof r.now === "string" ? { now: r.now } : {}) };
}

/** The answer of an engine that is up, seen from the screen: its token, or null when it is silent or absent. */
export const liveToken = (alive: Alive | null, now: number): string | null =>
  alive !== null && now - alive.at <= ALIVE_STALE_MS ? alive.token : null;

export type Probe = { alive(pid: number): boolean; command(pid: number): string | null };
/**
 * What a pid file says about the engine it names:
 * - `live`: our engine, answering (or one that started a moment ago): the new engine leaves it the folder;
 * - `stale`: nobody holds the folder (no such process, or a pid that another program took: its command is not ours);
 * - `hung`: our program, but silent for longer than it takes to start: it is stopped, then replaced.
 */
export function judge(held: PidFile | null, alive: Alive | null, probe: Probe, now: number): "live" | "stale" | "hung" {
  if (held === null || !probe.alive(held.pid)) return "stale";
  if (!(probe.command(held.pid) ?? "").includes(COMMAND_MARK)) return "stale";
  if (alive !== null && alive.token === held.token && now - alive.at <= ALIVE_STALE_MS) return "live";
  return now - held.at <= STARTUP_GRACE_MS ? "live" : "hung";
}
