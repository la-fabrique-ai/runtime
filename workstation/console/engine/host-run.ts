// T-241.3 — CRITICAL FILE (workstation/README.md): the one place where the console's engine starts `forge update` for a host (action `hosts.run`). What is started is fixed:
//   <the pinned forge of the console> update --host <alias> --steps-file <file of this machine> [--answer <q>]...
// in the folder of the forge clone the console works in, with no shell (an argument list), its input on nothing (/dev/null), its output in a file of this machine, in a process group of its own
// (`detached`, `unref`): it goes on when the page, the engine or the console is gone, and the state file (host-run-state.ts) is how a later engine finds it.
// No argument comes from a host or an agent. The alias is checked by its form AND against the inventory of this machine before anything is made; an `--answer` is one of the closed list of
// `forge update` (its two questions), given only when the screen asked for it: `--force` is never given. Every check of `hosts.run-state` is made again here, on a fresh reading: a launch
// decides on what it reads now. The engine never opens the connection (a reading that finds it closed refuses), never pulls, never stops a run (there is no gesture « Arrêter »).
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { isUpdateAnswer } from "../../src/commands/machine/update.ts";
import { readSteps } from "../../../shared/src/steps/steps-file.ts";
import type { HostRunView } from "./contract.ts";
import { CommandError } from "./contract.ts";
import { BLOCK_SENTENCES, inventoryHost, readBlocks } from "./host-run-read.ts";
import { deployedOf, finish, isRunning, readRecord, REAL, runPaths, takeStartLock, viewRun, writeRecord, type RunDeps, type RunRecord } from "./host-run-state.ts";

/** The closed answers the screen asks for: a list of the known ones, each once; anything else is refused before anything is made. */
export function givenAnswers(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 8 || !raw.every((a) => typeof a === "string" && isUpdateAnswer(a))) throw new CommandError("Réponse inconnue : rien n’est lancé.");
  return [...new Set(raw as string[])];
}

/** The argument list of the command: fixed, whatever the host or its agents say. */
export const updateArgv = (bin: string, alias: string, stepsFile: string, answers: readonly string[]): string[] =>
  [bin, "update", "--host", alias, "--steps-file", stepsFile, ...answers.flatMap((a) => ["--answer", a])];

/** `hosts.run`: start `forge update` for the host, detached, then say the run as a screen reads it. */
export async function runHost(hostName: unknown, answersRaw: unknown, root: string, bin: string, deps: RunDeps = REAL): Promise<HostRunView> {
  const host = inventoryHost(hostName); // the form and the inventory: before any process, any file, any call
  const answers = givenAnswers(answersRaw);
  const refuse = (code: keyof typeof BLOCK_SENTENCES): never => { throw new CommandError(BLOCK_SENTENCES[code], code); };
  const first = await readBlocks(host, root, bin, deps);
  if (first.blocks[0] !== undefined) return refuse(first.blocks[0].code);
  const release = takeStartLock(host.name, deps);
  if (release === null) return refuse("running_here"); // another start is under way: a double click starts one
  try {
    const now = readRecord(host.name);
    if (now !== null && isRunning(now, deps)) return refuse("running_here");
    const p = runPaths(host.name);
    const startedAt = deps.now().toISOString();
    for (const f of [p.steps, p.output]) { try { unlinkSync(f); } catch { /* none yet */ } }
    writeFileSync(p.steps, "", { mode: 0o600 });
    const out = openSync(p.output, "a", 0o600);
    const from = deployedOf(host.name);
    const record: RunRecord = { v: 1, host: host.name, kind: "update", state: "running", startedAt, pid: null, launcher: process.pid, ...(from ? { from } : {}),
      steps: readSteps("", "update").steps, stepsKnown: true, output: [], cut: false };
    writeRecord(record);
    const [file, ...args] = updateArgv(bin, host.name, p.steps, answers);
    let child;
    try {
      child = spawn(file!, args, { cwd: root, detached: true, stdio: ["ignore", out, out], env: process.env, shell: false });
    } catch {
      closeSync(out);
      finish(host.name, startedAt, { exit: 127 }, deps);
      throw new CommandError("La mise à jour n’a pas pu être lancée.");
    }
    closeSync(out);
    // A program that cannot start is a failed run, said as one; one that starts is followed by its exit. The exit comes after this gesture has returned: the places of this machine's state are
    // the ones this gesture had (the same ones in the console's engine, which never changes them; a test gives the engine its environment for the length of a gesture only).
    const places = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, FORGE_HOME: process.env.FORGE_HOME };
    const ended = (how: { exit?: number; signal?: boolean }): void => {
      const kept = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, FORGE_HOME: process.env.FORGE_HOME };
      for (const [k, v] of Object.entries(places)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      try { finish(host.name, startedAt, how, deps); } catch { /* the state is read again by the next reading, which ends the run itself */ } finally {
        for (const [k, v] of Object.entries(kept)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      }
    };
    child.on("error", () => ended({ exit: 127 }));
    child.on("exit", (code, signal) => ended(code !== null ? { exit: code } : { signal: signal !== null }));
    child.unref();
    if (child.pid !== undefined) writeRecord({ ...record, pid: child.pid });
    return { host: host.name, run: viewRun(host.name, deps), blocks: [{ code: "running_here", gesture: "wait" }], lock: first.lock, ...(first.heldBy ? { heldBy: first.heldBy } : {}), origin: first.origin };
  } finally { release(); }
}
