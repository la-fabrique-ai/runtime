// forge team up: converge the project on the host, then add each container as a machine of
// Herdr App. forge update, forge init, forge start, forge add and forge connect run it too.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { checkLocalHc } from "../../services/herdr/hc.ts";
import { missingMachines, syncMachines } from "../../services/herdr/machines.ts";
import { prepareMirrors, staleMessage } from "../../services/git/mirror-levels.ts";
import { answered, banHint, HostUnreachable, remoteAttach, remoteAttachForwarding, remoteExec, TEAM_USAGE, type TeamLaptopOptions } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import type { LeftInstance } from "../../services/host/last-update.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { StepsWriter } from "../../services/host/steps-writer.ts";
import { printNextSteps, type NextAction } from "../../ui/next-steps.ts";

export const STATUS = ["forge-host", "team", "status", "--json", "--quick"];

// Whether the host has a project: its team status answers (forge install's
// last line). A host that cannot say counts as one without.
export async function hasProject(ctx: Context, host: LaptopHost): Promise<boolean> {
  return (await remoteExec(ctx, host, STATUS)).code === 0;
}

// Every container of the project is there (forge init's team step): read by
// the status line, without a session or a GitHub connection.
export async function teamReady(ctx: Context, host: LaptopHost): Promise<boolean> {
  const r = answered(host, await remoteExec(ctx, host, STATUS));
  if (r.code !== 0) return false;
  const members = parseMembers(r.stdout);
  if (members === null || members.length === 0 || !members.every((m) => m.present === true)) return false;
  // The orchestrator runs only in a running control container.
  if (members.find((m) => m.kind === "control")?.orchestrator !== "active") return false;
  // Each container is a machine of Herdr App (a team up stopped before it adds them is not done).
  try {
    return (await missingMachines(ctx, host, members.map((m) => m.name))).length === 0;
  } catch (e) {
    if (e instanceof ForgeError) return false;
    throw e;
  }
}

// `vm` : un exécuteur VM (absent pour un container, et d'un hôte plus ancien).
type StatusRow = { name: string; present?: boolean; kind?: string; orchestrator?: string; restart?: string; vm?: boolean };

// The host's status is an object with `members`; an older host printed the
// members as a bare array, which still gives the names (and no `present`).
function parseMembers(stdout: string): StatusRow[] | null {
  try {
    const parsed = JSON.parse(stdout) as unknown;
    const rows = Array.isArray(parsed) ? parsed : (parsed as { members?: unknown }).members;
    return Array.isArray(rows) ? (rows as StatusRow[]) : null;
  } catch {
    return null;
  }
}

// hc first: a Mac whose hc is not the pinned version converges nothing, so that
// the host is never changed for machines that cannot be added. forge update
// runs it too, after deploying forge.
// `todo`: where what is left to do goes, for the caller's final block (forge
// update adds its own); without it, up writes its own block.
// `left`: où vont les VM que l'hôte a laissées en attente d'un redémarrage (nom, raison), pour ce que `forge update` garde.
export async function up(ctx: Context, host: LaptopHost, todo?: NextAction[], left?: LeftInstance[], steps?: StepsWriter): Promise<number> {
  const mine: NextAction[] = [];
  await checkLocalHc(ctx);
  // Which containers exist before the host converges: the ones that appear were
  // created by this `team up`, and their machines (if any) hold an old core.
  const before = await presentContainers(ctx, host);
  // The mirrors this machine pushes (level 2) first, with no agent and no touch; the agent is forwarded only
  // when a repository has no other way (level 3). A level 2 repository this machine cannot push is said, and
  // the host converges with the mirror it has.
  const prepared = await prepareMirrors(ctx, host);
  for (const l of prepared.late) ctx.err(`WARNING: ${staleMessage(l)}`);
  // With a steps file, the host announces its phases on its output, in a fixed format (--announce-steps): the lines are
  // read here, taken out of what the human sees, and written to the file. Without one, the call is what it always was.
  const announced = steps?.enabled === true;
  const converge = ["forge-host", "team", "converge", ...(announced ? ["--announce-steps"] : [])];
  const attach = announced ? { onStdoutLine: (line: string) => steps.converge(line) } : undefined;
  const converged = await (prepared.needAgent ? remoteAttachForwarding(ctx, host, converge, attach) : remoteAttach(ctx, host, converge, false, attach));
  if (converged === 255) throw new HostUnreachable(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)`);
  if (converged !== 0) return converged;
  const status = await remoteExec(ctx, host, STATUS);
  if (status.code === 255) throw new HostUnreachable(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)${banHint(host, status.stderr)}`);
  if (status.code !== 0) {
    throw new ForgeError(`forge team status failed on ${host.name}: ${status.stderr.trim() || `exit code ${status.code}`}`);
  }
  const rows = parseMembers(status.stdout);
  if (rows === null) throw new ForgeError(`forge team status on ${host.name} printed something unreadable`);
  if (pilotIsStale(status.stdout)) {
    (todo ?? mine).push({
      todo: "give the Pilot a new session",
      command: `forge pilot --fresh --host ${host.name}`,
      why: ["its instructions changed, and its session keeps the old ones"],
      cost: "ends the Pilot's current conversation",
      canWait: true,
    });
  }
  const recreated = before === null ? [] : rows.filter((r) => r.present === true && !before.has(r.name)).map((r) => r.name);
  const { added, removed, replaced, stale } = await syncMachines(ctx, host, rows.map((m) => m.name), recreated);
  for (const name of added) ctx.out(`Added Herdr App machine ${name}.`);
  // The word for what a machine is: a VM executor says VM, the others container.
  const noun = (name: string): string => (rows.find((r) => r.name === name)?.vm === true ? "VM" : "container");
  for (const name of replaced) ctx.out(`Replaced Herdr App machine ${name}: its ${noun(name)} was recreated.`);
  for (const name of removed) ctx.out(`Removed Herdr App machine ${name}.`);
  for (const name of stale) {
    ctx.err(`NOTE: Herdr App's machine ${name} still points at the ${noun(name)}'s previous core: click "Connect" on it in Herdr App.`);
  }
  if (added.length + replaced.length + removed.length + stale.length === 0) ctx.out("Herdr App's machines are up to date.");
  // A VM that holds a mission waits for a restart: the host does it once the mission is released, and
  // `forge team up` is what restarts it at once if it is free by then.
  (todo ?? mine).push(...restartActions(host, rows));
  left?.push(...rows.filter((r) => typeof r.restart === "string").map((r) => ({ name: r.name, reason: `waits for a restart (${r.restart})` })));
  if (todo === undefined) printNextSteps(ctx, mine);
  return 0;
}

// One action for every VM the host marked as waiting for a restart (`restart` of its status row).
export function restartActions(host: LaptopHost, rows: readonly StatusRow[]): NextAction[] {
  return rows.filter((r) => typeof r.restart === "string").map((r) => ({
    todo: "restart the VMs that wait for it, once their mission is released",
    command: `forge team up --host ${host.name}`,
    why: [`${printableText(r.name)} waits for a restart (${printableText(r.restart!)})`],
    cost: "restarts the VM, which takes no new mission until then",
    canWait: true,
  }));
}

// The host's status says the Pilot's session runs on old instructions and the host will not restart it by itself: a host that
// reports `pilotRestart` (T-167) restarts it as soon as it is at rest, so nothing is asked of the human; an older one still is.
function pilotIsStale(stdout: string): boolean {
  try {
    const status = JSON.parse(stdout) as { pilotStale?: unknown; pilotRestart?: unknown };
    return status.pilotStale === true && status.pilotRestart === undefined;
  } catch {
    return false;
  }
}

// The containers that exist on the host, or null when it cannot say (nothing is
// then assumed about what `converge` creates).
async function presentContainers(ctx: Context, host: LaptopHost): Promise<Set<string> | null> {
  const r = await remoteExec(ctx, host, STATUS);
  if (r.code !== 0) return null;
  const rows = parseMembers(r.stdout);
  return rows === null || rows.some((x) => x.present === undefined) ? null : new Set(rows.filter((x) => x.present).map((x) => x.name));
}

// forge team up: a project converges as a whole, without a name.
export async function upCommand(ctx: Context, args: string[], opts: TeamLaptopOptions): Promise<number> {
  if (args[0] !== undefined) throw new ForgeError(`a project converges as a whole: forge team up, without a name.\n${TEAM_USAGE}`);
  return up(ctx, await selectHost(ctx, opts.host));
}
