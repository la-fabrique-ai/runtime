// T-205.2: the project's preparation as the Project page reads it (action `prepare.state`). Only reads: the script's version from the host, the executors' versions from the team
// (`status`), and the `.runtime/prepare/` folder of a clone on this machine, whose path is the one `hosts.json` holds (never written here, and no `git`: the engine runs `git` in
// git-read.ts only). The folder of a clone is an agent's code, so it is read as `forge project prepare send` reads a folder before sending it (no link, bounded), and never executed.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { printable } from "../../../shared/src/safe-text/printable.ts";
import { readLocalScript } from "../../src/commands/project/prepare.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import type { PrepareOverview, TeamMember } from "./contract.ts";
import { readPrepare, teamStatus, type Forge } from "./forge.ts";

const isDirectory = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
const STEPS = new Set(["removed", "created", "packages", "script", "clones", "token"]);
const short = (v: unknown, max: number): string | null => (typeof v === "string" && v !== "" ? printable(v).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "").slice(0, max) : null);

/** The version of the first registered clone of this host (by name) that holds a `.runtime/prepare/` folder. */
function localFolder(host: string, hostScript: string | null): PrepareOverview["local"] {
  const clones = Object.entries(loadHosts().find((h) => h.name === host)?.clones ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (clones.length === 0) return { state: "no-clone" };
  for (const [repository, path] of clones) {
    const folder = join(path, ".runtime", "prepare");
    // A link at `.runtime` or at the folder is not followed: the folder must be the clone's own.
    if (lstatSync(join(path, ".runtime"), { throwIfNoEntry: false })?.isDirectory() !== true || !isDirectory(folder)) continue;
    try {
      const { fingerprint } = readLocalScript(folder);
      return { state: "read", repository, fingerprint, ...(hostScript !== null ? { same: fingerprint === hostScript } : {}) };
    } catch { return { state: "unreadable", repository }; }
  }
  return { state: "no-folder" };
}

function executorsOf(members: readonly { name: string; kind: string; present: boolean; prepare?: TeamMember["prepare"]; rebuild?: unknown }[], script: string | null): NonNullable<PrepareOverview["executors"]> {
  const here = members.filter((m) => m.kind === "executor" && m.present);
  const rebuilding: NonNullable<PrepareOverview["executors"]>["rebuilding"] = [];
  for (const m of members) {
    const b = m.rebuild as { state?: unknown; step?: unknown; behind?: unknown; since?: unknown } | null | undefined;
    if (m.kind !== "executor" || typeof b !== "object" || b === null) continue;
    const executor = short(m.name, 80), since = short(b.since, 40);
    if (executor === null) continue;
    if (b.state === "rebuilding") rebuilding.push({ executor, state: "rebuilding", step: typeof b.step === "string" && STEPS.has(b.step) ? b.step : null, since });
    else if (b.state === "queued") rebuilding.push({ executor, state: "queued", behind: short(b.behind, 80), since });
  }
  const state = (m: (typeof here)[number]) => m.prepare?.state;
  return {
    present: here.length,
    played: here.filter((m) => script !== null && state(m) === "prepared" && m.prepare?.fingerprint === script).length,
    failed: here.filter((m) => state(m) === "failed").length,
    redo: here.filter((m) => state(m) === "redo").length,
    rebuilding,
  };
}

export async function readPrepareOverview(forge: Forge): Promise<PrepareOverview> {
  const read = await readPrepare(forge);
  const script = read.script?.fingerprint ?? null;
  const local = localFolder(forge.host, script);
  if (!read.supported) return { host: forge.host, supported: false, script: null, local };
  const team = await teamStatus(forge).then((t) => t.members, () => undefined);
  const prepared = (m: { prepare?: unknown }) => m.prepare as TeamMember["prepare"];
  return { host: forge.host, supported: true, script: read.script,
    ...(team ? { executors: executorsOf(team.map((m) => ({ name: m.name, kind: m.kind, present: m.present, prepare: prepared(m), rebuild: (m as { rebuild?: unknown }).rebuild })), script) } : {}), local };
}
