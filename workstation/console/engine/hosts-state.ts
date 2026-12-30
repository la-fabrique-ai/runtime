// T-210.2: what the Hosts page reads of this machine's side of each host, and of this machine itself (action `hosts.state`). Reads only, and no connection: the machine's inventory
// (hosts.json), the file `forge update` left (last-update.json, read again and cleaned), the last successful reading of the host that the engine keeps in the console's own folder, and
// this machine's forge clone (through git-read.ts, the only place the engine runs git). Nothing here reaches the network, writes the inventory, or gives a path outside the home folder.
//
// The last successful reading (`<console folder>/hosts-read/<host>.json`) is the engine's own memory, never the inventory: the time, the version `hello` gave (text and commit), the summary of the
// project. It is written in one gesture (a neighbouring file, then a rename; mode 0600), cleaned and bounded on writing and again on reading, and forgotten when the machine forgets the host.
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createContext } from "../../../shared/src/system/context.ts";
import { printable } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { REPO_NAME } from "../../../shared/src/config/project-config.ts";
import { forgeHome, repoRoot } from "../../src/services/install/paths.ts";
import { LIMA_NAME } from "../../src/services/install/lima.ts";
import { stampText } from "../../src/services/host/capability.ts";
import { readLastUpdate } from "../../src/services/host/last-update.ts";
import { loadHosts, validHostName, type LaptopHost } from "../../src/services/host/state.ts";
import { behindCount, originDistance, tipStamp } from "./git-read.ts";
import type { HostCard, HostLastRead, HostsState, StationState } from "./contract.ts";

const FOLDER = "hosts-read";
const COMMIT = /^[0-9a-f]{7,64}$/;
const REPOSITORIES_MAX = 20;
const LIMA_MS = 5_000;

const one = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const text = [...printable(v).replace(INVISIBLE, "").trim()].slice(0, max).join("");
  return text === "" ? null : text;
};

/** A path of this machine as the page may show it: inside the home folder it is `~/…`; anywhere else it is not given at all. */
export function homeShort(path: unknown): string | null {
  if (typeof path !== "string") return null;
  const home = forgeHome().replace(/\/+$/, "");
  const text = one(path, 400);
  if (text === null || home === "" || !text.startsWith("/")) return null;
  if (text === home) return "~";
  return text.startsWith(`${home}/`) && !text.includes("/../") && !text.endsWith("/..") ? `~${text.slice(home.length)}` : null;
}

// What is kept of a reading: only the closed fields below, each bounded.
export function cleanRead(raw: unknown): HostLastRead | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || typeof o.at !== "string" || !Number.isFinite(Date.parse(o.at))) return null;
  const p = typeof o.project === "object" && o.project !== null ? o.project as Record<string, unknown> : null;
  const repositories = p !== null && Array.isArray(p.repositories) ? p.repositories.filter((r): r is string => typeof r === "string" && REPO_NAME.test(r)).slice(0, REPOSITORIES_MAX) : [];
  const executors = p !== null && typeof p.executors === "number" && Number.isSafeInteger(p.executors) && p.executors >= 0 && p.executors <= 10_000 ? p.executors : null;
  const mode = p !== null && (p.mode === "supervised" || p.mode === "contributor") ? p.mode : null;
  return {
    at: new Date(o.at).toISOString(),
    version: one(o.version, 60), commit: typeof o.commit === "string" && COMMIT.test(o.commit) ? o.commit : null,
    ...(p !== null ? { project: { repositories, executors, mode } } : {}),
  };
}

const readPath = (home: string, host: string): string => join(home, FOLDER, `${host}.json`);

export function readLastRead(home: string, host: string): HostLastRead | null {
  if (!validHostName(host)) return null;
  try { return cleanRead(JSON.parse(readFileSync(readPath(home, host), "utf8"))); } catch { return null; }
}

/** A successful reading of a host: what it gave is merged into what was kept (the time is now), cleaned, and written in one gesture. Never throws: a failure to keep is no failure to read. */
export function recordRead(home: string, host: string, now: Date, seen: { version?: string | null; commit?: string | null; project?: HostLastRead["project"] }): void {
  if (!validHostName(host)) return;
  try {
    const was = readLastRead(home, host);
    const value = cleanRead({
      v: 1, at: now.toISOString(),
      version: seen.version !== undefined ? seen.version : was?.version ?? null,
      commit: seen.commit !== undefined ? seen.commit : was?.commit ?? null,
      project: seen.project ?? was?.project,
    });
    if (value === null) return;
    const path = readPath(home, host);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 1, ...value }) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch { /* the page then says « never read » or keeps the older reading */ }
}

// The readings of hosts this machine forgot go with them.
function forgetReads(home: string, known: ReadonlySet<string>): void {
  try {
    for (const name of readdirSync(join(home, FOLDER))) {
      const m = /^(.+)\.json$/.exec(name);
      if (m !== null && !known.has(m[1]!)) unlinkSync(join(home, FOLDER, name));
    }
  } catch { /* none yet */ }
}

/** Lima's one answer about the VM of this machine; asked only for a Lima host that does not answer, bounded in time and in output. */
async function limaState(): Promise<"stopped" | "running" | "unknown"> {
  try {
    const r = await createContext().exec(["limactl", "list", "--json", LIMA_NAME], { timeoutMs: LIMA_MS, maxOutputBytes: 65_536 });
    if (r.code !== 0 || r.timedOut === true || r.tooLarge === true) return "unknown";
    const line = r.stdout.split("\n").find((l) => l.trim() !== "");
    const status = (JSON.parse(line ?? "null") as { status?: unknown } | null)?.status;
    return status === "Stopped" ? "stopped" : status === "Running" ? "running" : "unknown";
  } catch { return "unknown"; }
}

async function cardOf(home: string, host: LaptopHost, root: string, bin: string): Promise<HostCard> {
  const lastRead = readLastRead(home, host.name);
  const update = host.attached === true ? null : readLastUpdate(host.name);
  const folder = host.briefs === undefined ? undefined : { folder: homeShort(host.briefs.folder), set: one(host.briefs.set, 80) ?? "" };
  const deployed = host.deployed !== undefined && COMMIT.test(host.deployed) ? host.deployed.slice(0, 7) : undefined;
  const playbookAt = host.playbookAt !== undefined && Number.isFinite(Date.parse(host.playbookAt)) ? new Date(host.playbookAt).toISOString() : undefined;
  return {
    host: host.name, kind: host.kind, attached: host.attached === true,
    ...(deployed ? { deployed } : {}), ...(playbookAt ? { playbookAt } : {}),
    ...(folder ? { briefs: folder } : {}),
    repositories: (host.project?.repositories ?? []).filter((r) => REPO_NAME.test(r)).slice(0, REPOSITORIES_MAX),
    lastRead,
    lag: lastRead?.commit ? await behindCount(root, lastRead.commit) : null,
    update: update === null ? { state: "unknown" } : { state: "read", at: update.at, ...(update.from ? { from: update.from } : {}), ...(update.to ? { to: update.to } : {}), redo: update.redo, left: update.left, output: update.output },
    // The argv of the terminal gestures: this exact shape, the alias from the inventory (checked by `validHostName`). An attached host is neither updated nor installed nor removed from here.
    commands: host.attached === true || !validHostName(host.name) ? {} : { update: [bin, "update", "--host", host.name], install: [bin, "install", "--host", host.name], remove: [bin, "remove", "--host", host.name] },
  };
}

// `node_modules` is the one the lockfile asks for when pnpm's copy of the lockfile in it equals the checkout's: two bounded reads, nothing run.
function dependencies(root: string): StationState["dependencies"] {
  try {
    const modules = statSync(join(root, "node_modules"), { throwIfNoEntry: false });
    if (modules === undefined) return "missing";
    const read = (path: string): string | null => { const st = statSync(path, { throwIfNoEntry: false }); return st !== undefined && st.isFile() && st.size <= 8 * 1024 * 1024 ? readFileSync(path, "utf8") : null; };
    const wanted = read(join(root, "pnpm-lock.yaml")), installed = read(join(root, "node_modules", ".pnpm", "lock.yaml"));
    return wanted === null || installed === null ? "unknown" : wanted === installed ? "installed" : "outdated";
  } catch { return "unknown"; }
}

/** How far this machine's clone is from `origin/main` as the last fetch left it (no network, never a pull). */
export async function originState(root: string): Promise<StationState["origin"]> {
  const distance = await originDistance(root);
  return distance === null ? { state: "unknown" }
    : distance.behind === 0 && distance.ahead === 0 ? { state: "current" }
    : distance.ahead === 0 ? { state: "behind", count: distance.behind }
    : distance.behind === 0 ? { state: "ahead", count: distance.ahead }
    : { state: "diverged", behind: distance.behind, ahead: distance.ahead };
}

async function station(root: string): Promise<StationState> {
  const tip = await tipStamp(root);
  const origin = await originState(root);
  return {
    folder: homeShort(root), version: tip === null ? "unknown" : stampText({ commit: tip.commit, date: tip.date }), origin, dependencies: dependencies(root),
    // Nothing stamps the assembled screen with a version (install.ts writes a hash of its files, which is no version): « unknown », never guessed.
    screen: null,
  };
}

/** `hosts.state`: every host of the inventory, and this machine. `unreachable`: aliases the screen says do not answer (a Lima one is asked of Lima, once). */
export async function readHostsState(home: string, unreachable: readonly string[] = [], root: string = repoRoot(), bin = "forge"): Promise<HostsState> {
  const hosts = loadHosts();
  forgetReads(home, new Set(hosts.map((h) => h.name)));
  const silent = new Set(unreachable.filter((a): a is string => typeof a === "string" && validHostName(a)));
  const cards = await Promise.all(hosts.map(async (h) => {
    const card = await cardOf(home, h, root, bin);
    if (h.kind === "lima" && silent.has(h.name)) { card.vm = await limaState(); if (card.vm === "stopped") card.vmName = LIMA_NAME; }
    return card;
  }));
  return { hosts: cards, station: await station(root), commands: { attach: [bin, "attach"], install: [bin, "install"] } };
}
