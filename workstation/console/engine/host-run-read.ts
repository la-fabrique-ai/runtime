// T-241.3: what the page reads of a host's run, and what stops a new one (actions `hosts.run-state`, and the checks `hosts.run` makes again before it starts anything). The run itself is
// the state file (host-run-state.ts). What stops a launch is a closed list (shared/src/console-engine/host-run.ts), each code with the gesture that settles it; a clone that is behind
// `origin/main` is said apart (`origin`) and never stops anything: the console never pulls.
// The shared connection is looked at (`ssh -O check`, nothing is sent) and NEVER opened here: when it is closed the host is not asked at all, so no signature is ever requested by a reading.
import { realpathSync } from "node:fs";
import { relative, isAbsolute } from "node:path";
import { createContext } from "../../../shared/src/system/context.ts";
import { RUN_BLOCKS, type RunBlockCode } from "../../../shared/src/console-engine/host-run.ts";
import { cleanLine } from "../../src/services/host/last-update.ts";
import { connectionOpen } from "../../src/services/host/connection.ts";
import { stationName, UPDATE_LOCK_CAPABILITY } from "../../src/services/host/update-lock.ts";
import { loadHosts, validHostName, type LaptopHost } from "../../src/services/host/state.ts";
import type { HostRunView } from "./contract.ts";
import { CommandError } from "./contract.ts";
import { missingDependencies } from "./deps.ts";
import { originState } from "./hosts-state.ts";
import { call } from "./rpc.ts";
import { isRunning, readRecord, REAL, viewRun, type RunDeps } from "./host-run-state.ts";

/** The host of the inventory a name stands for; the form is checked first, then the inventory. Nothing else is ever run for a name that is neither. */
export function inventoryHost(name: unknown): LaptopHost {
  const host = typeof name === "string" && validHostName(name) ? loadHosts().find((h) => h.name === name) : undefined;
  if (host === undefined) throw new CommandError("Hôte inconnu.");
  return host;
}

/** Whether `bin` (what the console would run) belongs to the clone `root` the console works in, links followed. A `forge` that cannot be resolved is not the clone's. */
export function binaryOfClone(bin: string, root: string): boolean {
  try {
    const inside = relative(realpathSync(root), realpathSync(bin));
    return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside);
  } catch { return false; }
}

export const BLOCK_SENTENCES: Record<RunBlockCode, string> = {
  dependencies_missing: "Les dépendances du clone de forge de ce poste ne sont pas installées : lancez pnpm install dans ce clone, dans un terminal.",
  other_clone: "Le forge que la console lancerait n’est pas celui du clone où elle travaille : rien n’est lancé.",
  connection_closed: "La connexion à l’hôte est fermée : rouvrez-la, la console ne le fait jamais seule.",
  running_here: "Une mise à jour ou une installation de cet hôte est en cours depuis ce poste.",
  running_elsewhere: "Une mise à jour ou une installation de cet hôte est en cours depuis un autre poste.",
  installed_elsewhere: "Cet hôte a été installé depuis un autre poste : ce poste ne peut pas le mettre à jour.",
};

type Reading = Pick<HostRunView, "blocks" | "lock" | "heldBy" | "origin">;

/**
 * Every check, one time. `fresh`: the host is asked now (a launch decides on what it reads itself, never on what an earlier reading saw). The host is asked only through an open connection.
 */
export async function readBlocks(host: LaptopHost, root: string, bin: string, deps: RunDeps = REAL): Promise<Reading> {
  const found = new Set<RunBlockCode>();
  const origin = await originState(root);
  let lock: HostRunView["lock"] = "unread";
  let heldBy: HostRunView["heldBy"];
  if (host.attached === true) found.add("installed_elsewhere");
  if (missingDependencies(root) !== null) found.add("dependencies_missing");
  if (!binaryOfClone(bin, root)) found.add("other_clone");
  const record = readRecord(host.name);
  if (record !== null && isRunning(record, deps)) found.add("running_here");
  if (host.attached !== true) {
    if (!(await connectionOpen(createContext(), host))) found.add("connection_closed");
    else {
      try {
        const hello = await call(host.name, "hello", {}, { fresh: true });
        if (!(hello.data.capabilities ?? []).includes(UPDATE_LOCK_CAPABILITY)) lock = "not-seen";
        else {
          const held = (await call(host.name, "status", {}, { fresh: true })).data.updateLock;
          if (held === undefined) lock = "free";
          else {
            lock = "held";
            heldBy = { station: cleanLine(held.station, 64), kind: held.kind, since: cleanLine(held.since, 40) }; // a text of another machine: cleaned, shown as it is
            if (held.station === stationName()) found.add("running_here"); else found.add("running_elsewhere");
          }
        }
      } catch { lock = "unread"; }
    }
  }
  const blocks = (Object.keys(RUN_BLOCKS) as RunBlockCode[]).filter((c) => found.has(c)).map((code) => ({ code, gesture: RUN_BLOCKS[code] }));
  return { blocks, lock, ...(heldBy ? { heldBy } : {}), origin };
}

/** `hosts.run-state`: the last run of the host, what stops a new one, and the lock. */
export async function readHostRun(hostName: unknown, root: string, bin: string, deps: RunDeps = REAL): Promise<HostRunView> {
  const host = inventoryHost(hostName);
  const reading = await readBlocks(host, root, bin, deps);
  return { host: host.name, run: viewRun(host.name, deps), ...reading };
}
