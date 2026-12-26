// The passage of a forge in place: every container that still has the old direct rule (read from its
// effective eth0, never a label) is moved behind the proxy, one by one, without losing a ticket. Called by the
// convergence (`forge update`, `forge team converge`); running it again finishes what was left.
//
//   - A container without a mission changes rule at once (the change is made stopped); one on a mission is left
//     until its mission ends. The mission lock is held for the stop, the change and the restart, so that no
//     mission is assigned in between.
//   - Before the rule of any container changes, the proxy must answer and let through what that container needs
//     (passage-reach.ts). A check that fails changes nothing for that kind of container, says which name failed
//     and what the human can do, and the others go on.
//   - The orchestrator changes between two of its turns: under the mission lock, which every assignment, release
//     and return of a mission takes. The control container (the Pilot) goes last, when the Pilot is not at work,
//     not in a conversation and no preparation turn is open; its session ends and the convergence starts it again.
//   - The profile's card changes after all of them, once nothing inherits the old one (agent-profile.ts).
//   - The preview has no state worth keeping: it is removed when it does not run and rebuilt on the proxy rule at
//     its next use (its descriptor says so).
// Nothing here gives a container a direct way out: a container either keeps its old rule, unchanged, or has
// the proxy's.
import { ForgeError, answerText, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProxyPlan } from "../../../../shared/src/system/ipv4.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import { withMissionLock } from "../../container-api/mission-lock.ts";
import { readControl } from "../../workstation-api/control.ts";
import type { ForgeConfig } from "../config/config.ts";
import { provisioningMarker } from "../incus/containers.ts";
import { ensureRunning } from "../incus/session.ts";
import {
  SERVICE_STOP_MS, deleteInstance, forgeProject, listInstancesOrFail, startInstance, stopInstance, type Instance,
} from "../incus/incus.ts";
import { BUILD_INSTANCE, effectiveEgress, egressNames, proxyInstance, relayInstance } from "../incus/objects.ts";
import { CONTROL, ORCHESTRATOR } from "../project/project.ts";
import { PREVIEW } from "../project/provision.ts";
import { pilotMoment } from "../sessions/pilot.ts";
import { convergeAgentProfile } from "./agent-profile.ts";
import { PROBE, needsFor, probeReach, type Failure, type Kind, type Reach } from "./passage-reach.ts";
import { applyStrictSettings, moveBehindProxy, requireStrictRuntime } from "./strict.ts";

export type PassageOptions = {
  // The seams: how the check is made and how the control's moments are judged (tests replace them).
  verify?: (ctx: Context, plan: ProxyPlan, needs: { host: string; port: number }[]) => Promise<Reach>;
  pilotMoment?: (ctx: Context) => Promise<"absent" | "rest" | "working" | "talking">;
  // True when a preparation turn is open (the Pilot owes a step on a ticket being prepared); throws when unreadable.
  preparationOpen?: (ctx: Context) => Promise<boolean>;
  lockWaitMs?: number;
  pauseMs?: number;
};

export type PassageResult = { passed: string[]; left: { name: string; reason: string }[]; remaining: string[] | null };

const ORDER: Kind[] = ["executor", "preview", "orchestrator", "control"];
const LOCK_WAIT_MS = 20_000;

function kindOf(i: Instance): Kind | null {
  const role = i.config["user.forge.role"];
  if (role === "executor" || role === "preview" || role === "orchestrator" || role === "control") return role;
  return null;
}

async function preparationOpen(ctx: Context): Promise<boolean> {
  const r = await readControl(ctx, { op: "tickets" }) as { tickets: { preparing?: unknown; pilot?: { state?: unknown } | null }[] };
  return r.tickets.some((t) => t.preparing != null && t.pilot?.state === "working");
}

// The advice follows what the probe saw, and nothing else: the allowlist only for a name the proxy refused.
// `forge-host egress log` runs on the host (there is no `forge egress log` from the workstation).
export function adviceFor(failures: Failure[]): string {
  const causes = new Set(failures.map((f) => f.cause));
  const advice: string[] = [];
  if (causes.has("domain")) advice.push("Add the domain to the project's egress.allowlist and run forge setup.");
  if (causes.has("proxy")) advice.push("On the host, check that forge-proxy runs and answers, and read its journal with forge-host egress log.");
  if (causes.has("probe")) advice.push("On the host, check that the probe container starts and gets an address on the bridge.");
  if (causes.has("service")) advice.push("The proxy let the connection through but the service did not answer: try again later.");
  if (causes.has("timeout") || causes.has("unreadable")) advice.push("The probe did not give a usable answer: run forge update again.");
  return advice.length === 0 ? "" : ` ${advice.join(" ")}`;
}

const sleep = (ctx: Context, ms: number): Promise<void> => ctx.sleep ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms));

export async function runPassage(
  ctx: Context, cfg: ForgeConfig, ids: { uid: number; gid: number }, opts: PassageOptions = {},
): Promise<PassageResult> {
  const result: PassageResult = { passed: [], left: [], remaining: [] };
  const p = cfg.project;
  if (!p) return result;
  let instances: Instance[];
  try {
    instances = await listInstancesOrFail(ctx);
  } catch (e) {
    ctx.err(`WARNING: the containers could not be listed, nothing was moved behind the proxy: ${(e as Error).message}`);
    return result;
  }
  const names = egressNames(forgeProject());
  const members = instances.filter((i) => i.type === "container" && ![proxyInstance(), relayInstance(), PROBE, BUILD_INSTANCE].includes(i.name));
  const open = members.filter((i) => effectiveEgress(i.expandedDevices, names) === "open");
  const odd = members.filter((i) => effectiveEgress(i.expandedDevices, names) === "?" && kindOf(i) !== null);
  const left = (name: string, reason: string) => {
    result.left.push({ name, reason });
    ctx.out(`left: ${name}: ${reason}`);
  };

  if (open.length > 0 || odd.length > 0) {
    const kinds = new Set(open.map((i) => kindOf(i)));
    ctx.out(`Moving the containers that still have the old direct rule behind forge-proxy: ${open.map((i) => i.name).join(", ") || "none"}.`);
    if (kinds.has("orchestrator")) ctx.out(`  ${ORCHESTRATOR} restarts (a few seconds, between two of its turns).`);
    if (kinds.has("control")) {
      ctx.out(`  ${CONTROL} restarts, last, once the Pilot is not at work: the Pilot's conversation ends, and it starts again on a new session, from its notes and the tickets.`);
    }
    if (kinds.has("executor")) ctx.out("  An executor on a mission is left until its mission ends.");
  }
  for (const i of open.filter((x) => kindOf(x) === null)) left(i.name, "not a container forge knows (no role): left as it is, and the profile keeps the old card for it");
  for (const i of odd) left(i.name, "its eth0 matches neither the proxy rule nor the old direct one (changed by hand?): left as it is");

  let plan: ProxyPlan | null = null;
  if (open.length > 0) {
    try {
      plan = await requireStrictRuntime(ctx);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      for (const i of open) left(i.name, `${e.message}`);
    }
  }
  if (plan !== null) {
    const proxy = instances.find((i) => i.name === proxyInstance());
    if (proxy !== undefined && proxy.status !== "Running") await startInstance(ctx, proxyInstance());
    const verify = opts.verify ?? ((c: Context, pl: ProxyPlan, n: { host: string; port: number }[]) => probeReach(c, pl, n));
    const lock = { waitMs: opts.lockWaitMs ?? LOCK_WAIT_MS, busyError: new ForgeError("another change of mission is in progress") };
    for (const kind of ORDER) {
      const group = open.filter((i) => kindOf(i) === kind);
      if (group.length === 0) continue;
      // One check per kind, before anything of that kind changes.
      const { needs, unverifiable } = needsFor(kind, p);
      for (const line of unverifiable) ctx.out(`note: ${line}. With a closed list, add its domains to the project's egress.allowlist.`);
      const reach = await verify(ctx, plan, needs);
      if (!reach.ok) {
        const what = reach.failures.map((f) => `${f.name}: ${f.what}`).join("; ");
        const advice = adviceFor(reach.failures);
        for (const i of group) left(i.name, `the check before the change failed (${what}).${advice}`);
        continue;
      }
      for (const i of group) {
        const done = await moveOne(ctx, cfg, plan, kind, i, opts, lock);
        if (done === null) {
          result.passed.push(i.name);
          ctx.out(`passed: ${i.name} is now behind the proxy`);
        } else {
          left(i.name, done);
        }
      }
    }
  }

  // The profile, last.
  try {
    const profile = await convergeAgentProfile(ctx, cfg, ids);
    result.remaining = profile.waiting;
    if (profile.outcome !== "unchanged") ctx.out(`profile: the card of the agent profile is now the proxy's rule (${profile.outcome})`);
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: the agent profile could not be converged: ${e.message}`);
  }
  if (result.left.length > 0) {
    ctx.out(`Still to move: ${result.left.map((l) => l.name).join(", ")}. Run forge update again to finish (forge team converge does the same part).`);
  } else if (result.passed.length > 0) {
    ctx.out("Every container is behind the proxy.");
  }
  return result;
}

// Moves one container. Null: moved; a text: why it was left (nothing changed, or only a stricter rule).
async function moveOne(
  ctx: Context, cfg: ForgeConfig, plan: ProxyPlan, kind: Kind, i: Instance, opts: PassageOptions,
  lock: { waitMs: number; busyError: ForgeError },
): Promise<string | null> {
  const name = i.name;
  try {
    if (await provisioningMarker(ctx, name) !== null) return "it is half-provisioned: left as it is";
    if (kind === "preview") return await movePreview(ctx, name);
    if (kind === "control") {
      const moment = await controlMoment(ctx, opts);
      if (moment !== null) return moment;
      return await stopMoveStart(ctx, name, i.devices.eth0 !== undefined, i.status === "Running");
    }
    // Executor, orchestrator: under the mission lock, which assign, release and done all take.
    const verdict = await withMissionLock(async () => {
      const fresh = (await listInstancesOrFail(ctx)).find((x) => x.name === name);
      if (fresh === undefined) return "it is gone";
      if (kind === "executor") {
        const held = readHeld(fresh.config[MISSION_KEY]);
        if (held === "unreadable") return "its mission cannot be read: it is not free";
        if (held !== null) return `it holds a mission (${held.subtask}): moved when the mission ends`;
      }
      return stopMoveStart(ctx, name, fresh.devices.eth0 !== undefined, fresh.status === "Running");
    }, { target: name, ...lock });
    // The container is behind the proxy from here on: a failure of its settings is a warning, never "not moved".
    if (verdict === null && (kind === "orchestrator" || kind === "executor")) {
      try {
        if (kind === "orchestrator") await applyStrictSettings(ctx, name, plan, { agentHome: false });
        else {
          const now = (await listInstancesOrFail(ctx)).find((x) => x.name === name);
          if (now?.status === "Running") await applyStrictSettings(ctx, name, plan);
        }
      } catch (e) {
        if (!(e instanceof ForgeError)) throw e;
        ctx.err(`WARNING: ${name} is behind the proxy but its proxy settings could not be written: ${printableText(e.message)}. They follow at its next start.`);
      }
    }
    return verdict;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    return `not moved: ${printableText(e.message)}`;
  }
}

// Stop (when it runs), change the rule, start again (when it ran). A failure after the stop still starts it
// again: the rule is then the old one or already the proxy's, never anything looser.
async function stopMoveStart(ctx: Context, name: string, hasLocalNic: boolean, wasRunning: boolean): Promise<string | null> {
  if (wasRunning) {
    const stopped = await stopInstance(ctx, name);
    if (stopped.code !== 0) return `it could not be stopped: ${answerText(stopped.stderr) || `exit code ${stopped.code}`}`;
  }
  let failure: string | null = null;
  try {
    await moveBehindProxy(ctx, name, hasLocalNic);
  } catch (e) {
    failure = `not moved: ${printableText((e as Error).message)}`;
  }
  if (wasRunning) {
    try {
      await ensureRunning(ctx, name, { timeoutMs: SERVICE_STOP_MS });
    } catch (e) {
      if (failure === null) ctx.err(`WARNING: ${name} is behind the proxy but could not be started again: ${(e as Error).message}. forge team converge starts it.`);
      else failure += `; it could not be started again: ${(e as Error).message}`;
    }
  }
  return failure;
}

// A preview keeps nothing: removed when it does not run, rebuilt on the proxy rule at its next use.
async function movePreview(ctx: Context, name: string): Promise<string | null> {
  if (name !== PREVIEW) return "an unknown preview container: left as it is";
  const fresh = (await listInstancesOrFail(ctx)).find((x) => x.name === name);
  if (fresh?.status === "Running") return "a preview is running: it is rebuilt on the proxy rule at its next use, once stopped";
  const r = await deleteInstance(ctx, name);
  if (r.code !== 0) return `it could not be removed: ${answerText(r.stderr) || `exit code ${r.code}`}`;
  ctx.out(`${name} removed: it is rebuilt behind the proxy at its next use.`);
  return null;
}

// The control container has no mission and always runs: it moves when the Pilot is not at work.
async function controlMoment(ctx: Context, opts: PassageOptions): Promise<string | null> {
  const moment = await (opts.pilotMoment ?? pilotMoment)(ctx);
  if (moment === "working") return "the moment has not come: the Pilot is at work";
  if (moment === "talking") return "the moment has not come: the Pilot is in a conversation with you";
  const open = opts.preparationOpen ?? preparationOpen;
  let busy: boolean | null = null;
  for (let tries = 0; tries < 6 && busy === null; tries++) {
    try {
      busy = await open(ctx);
    } catch {
      // The orchestrator may be starting just after its own move.
      if (tries < 5) await sleep(ctx, opts.pauseMs ?? 5_000);
    }
  }
  if (busy === null) return "the moment has not come: the tickets in preparation could not be read";
  if (busy) return "the moment has not come: a preparation turn is open (the Pilot owes a step on a ticket)";
  return null;
}
