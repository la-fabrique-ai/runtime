// The engine in the test's own process: what a test of the engine calls instead of starting `engine.sh <action>`.
// `callEngine` is the shared helper (CLAUDE.md of workstation/console, « Tester le moteur »): it gives the engine a
// fresh memory (gate, caches, sessions, connection tables) and an environment of the test, then calls `command()`,
// the function the daemon calls for each request and one-shot.ts wraps.
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fakeSshChild, type FakeHost } from "./console-fake-ssh.ts";
import { forgetEngineState, command } from "../console/engine/engine.ts";
import { useGateForTests } from "../console/engine/rpc.ts";
import { resetSessions } from "../src/services/host/rpc-session.ts";
import { forgetOpenings } from "../src/services/host/connection.ts";
import { forgetAdminConnections } from "../src/services/host/admin-connection.ts";

// The place where the engine starts `ssh` (shared/src/system/context.ts, `spawn`): during a gesture, a call of `ssh` is answered by the
// fake of the test's host, in this process. Any other program is started as usual. The engine's own code is not changed for it.
let stood: FakeHost | null = null;
const realSpawn = cp.spawn;
cp.spawn = ((command: string, ...rest: unknown[]) => stood !== null && command === "ssh" ? fakeSshChild(stood, rest[0] as string[]) : (realSpawn as Function)(command, ...rest)) as typeof cp.spawn;
syncBuiltinESMExports();

/** The engine as a new process would find it: nothing remembered, and no wait between two reads of a host (tests only). */
export function freshEngine(): void {
  resetSessions();
  forgetOpenings();
  forgetAdminConnections();
  forgetEngineState();
  useGateForTests(0, async () => {});
}

const setEnv = (key: string, value: string | undefined): void => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };

/**
 * The engine in this process, as a new one: `work` runs with the test's host standing behind `ssh` and the test's environment, and may start
 * several calls at once (what `callEngine` cannot: it forgets the engine's memory at each call).
 */
export async function inEngine<T>(env: Record<string, string | undefined>, host: FakeHost, work: () => Promise<T>, keepMemory = false): Promise<T> {
  if (!keepMemory) freshEngine(); // keepMemory: a test of what a live engine remembers between two gestures (the daemon's case)
  stood = host;
  const cwd = process.cwd();
  process.chdir(host.home); // the old process's working directory: a relative `forge` of the settings is read from it
  const saved: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; setEnv(key, value); }
  try {
    return await work();
  } finally {
    stood = null;
    process.chdir(cwd);
    for (const [key, value] of Object.entries(saved)) setEnv(key, value);
  }
}

/** One gesture, in this process, on an engine that remembers nothing (a new process would not): the reply line, as one-shot.ts prints it. */
export async function callEngine(env: Record<string, string | undefined>, host: FakeHost, action: string, payload: object, keepMemory = false): Promise<any> {
  return inEngine(env, host, async () => JSON.parse(JSON.stringify(await command(action as never, JSON.stringify(payload)))), keepMemory);
}
