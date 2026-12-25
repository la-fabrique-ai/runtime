// forge egress [<owner/repo>] [strict|open] and forge egress log [<owner/repo>].
//
// Switching only touches Incus configuration of a STOPPED container (conntrack
// keeps connections opened before an ACL change alive). The calls are ordered
// so that an interruption leaves the container stricter, never looser: the ACL
// goes on first when going strict and comes off last when going open. The
// files inside the container follow when it next starts.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { readAllowlist } from "../../services/egress/allowlist.ts";
import { allowlistPath, configPath } from "../../services/config/paths.ts";
import { requireContainerForRepo } from "../../services/incus/containers.ts";
import { configSet, configSetMany, configUnset, deviceOverride, deviceRemove, deviceSet, forgeProject, listInstances, type Instance } from "../../services/incus/incus.ts";
import { effectiveEgress, egressNames, type EgressMode } from "../../services/incus/objects.ts";
import { ENV_KEYS, currentPlan, egressMismatch, proxyEnv, requireStrictRuntime } from "../../services/egress/strict.ts";
import { resolveRepo } from "./resolve.ts";
import { loadConfig } from "../../services/config/config.ts";
import { cmdLog } from "./egress-log.ts";

const USAGE = "Usage: forge egress [<owner/repo>] [strict|open] | forge egress log [<owner/repo>]\n" +
  "Old lines of the log may name the wrong container: addresses are reused.";
const MARKER = "user.forge.egress";

// The proxy serves one list for the whole project (executors.strict): with the default, "every public name",
// a container switched to strict by hand goes through the proxy but not through the closed list.
function warnOpenList(ctx: Context): void {
  if (loadConfig(configPath()).project?.executors.strict === true) return;
  ctx.err("WARNING: this project's proxy serves every public name on ports 80 and 443 (project.executors.strict is not true), " +
    "so a strict container does not reach only the allowlist. Set project.executors.strict to true and run forge setup for the closed list.");
}

function switchComplete(instance: Instance, mode: EgressMode): boolean {
  const marker = instance.config[MARKER];
  if (mode === "strict") {
    const env = proxyEnv(currentPlan());
    return marker === "strict" && Object.entries(env).every(([k, v]) => instance.config[`environment.${k}`] === v);
  }
  return (marker === "open" || marker === undefined) && !ENV_KEYS.some((k) => k in instance.config) &&
    instance.devices.eth0 === undefined;
}

export async function cmdEgress(ctx: Context, a?: string, b?: string): Promise<number> {
  if (a === "log") return cmdLog(ctx, b);
  if (b !== undefined && b !== "strict" && b !== "open") throw new ForgeError(USAGE);

  const repo = await resolveRepo(ctx, a, USAGE);
  validateRepo(repo);
  const container = await requireContainerForRepo(ctx, repo);
  const instance = (await listInstances(ctx)).find((i) => i.name === container);
  if (!instance) throw new ForgeError(`container ${container} not found.`);

  const names = egressNames(forgeProject());
  const current = effectiveEgress(instance.expandedDevices, names);

  if (b === undefined) {
    ctx.out(`${repo}: ${current}`);
    if (current === "strict") {
      warnOpenList(ctx);
      // Display only: the file is created by `forge setup`, never here.
      const path = allowlistPath();
      const entries = readAllowlist(path);
      ctx.out(entries === null
        ? `allowlist: ${path} (not created yet: run forge setup)`
        : `allowlist: ${path} (${entries.length} ${entries.length === 1 ? "entry" : "entries"})`);
    }
    const unfinished = egressMismatch(instance, names) ??
      (current !== "?" && !switchComplete(instance, current)
        ? `the switch of ${container} to ${current} is not complete (its marker, proxy environment and eth0 do not all match). ` +
          `Finish it on the stopped container: forge egress ${repo} ${current}`
        : null);
    if (unfinished !== null) ctx.err(`WARNING: ${unfinished}`);
    return 0;
  }

  if (current === "?") {
    throw new ForgeError(
      `${container}: its eth0 device does not match open or strict (changed by hand?). ` +
      `Refusing to overwrite it: inspect it with 'incus --project ${forgeProject()} config device show ${container}'.`);
  }
  // "Already" only when the switch is complete: an interrupted one leaves the
  // NIC in the new mode but the marker or the environment behind.
  if (current === b && switchComplete(instance, b)) {
    ctx.out(`${repo}: already ${b}`);
    return 0;
  }
  if (instance.status !== "Stopped") {
    throw new ForgeError(`${container} is running: stop it first: forge stop ${repo}`);
  }

  const mode: EgressMode = b;
  if (mode === "strict") warnOpenList(ctx);
  const changes = mode === "strict"
    ? await toStrict(ctx, container, instance.devices.eth0 !== undefined)
    : await toOpen(ctx, container, instance.config, instance.devices.eth0 !== undefined);
  for (const change of changes) ctx.out(`changed: ${change}`);
  ctx.out(`${repo}: now ${mode}. The settings inside the container follow when it next starts (forge team converge).`);
  return 0;
}

// Order: the NIC filter, then the environment, then the marker. Returns one
// line per step applied.
async function toStrict(ctx: Context, container: string, hasLocalNic: boolean): Promise<string[]> {
  const plan = await requireStrictRuntime(ctx);
  const names = egressNames(forgeProject());
  const nic = {
    "security.acls": names.strictAcl,
    "security.acls.default.egress.action": "reject",
    "security.acls.default.ingress.action": "reject",
  };
  await mustSucceed(`restricting the eth0 of ${container}`,
    hasLocalNic ? deviceSet(ctx, container, "eth0", nic) : deviceOverride(ctx, container, "eth0", nic));
  const proxy = proxyEnv(plan);
  const env = Object.fromEntries(Object.entries(proxy).map(([k, v]) => [`environment.${k}`, v]));
  await mustSucceed(`setting the proxy environment of ${container}`, configSetMany(ctx, container, env));
  await mustSucceed(`marking ${container} strict`, configSet(ctx, container, MARKER, "strict"));
  return [
    `eth0 filtered by ${names.strictAcl}, default egress and ingress reject`,
    `proxy environment set (${ENV_KEYS.length} keys, ${proxy.HTTPS_PROXY})`,
    `${MARKER}=strict`,
  ];
}

// Order: the marker, the environment, then the NIC filter last. Only keys the
// instance has are unset (Incus refuses to unset an absent one). Returns one
// line per step that had something to do.
async function toOpen(
  ctx: Context, container: string, config: Record<string, string>, hasLocalNic: boolean,
): Promise<string[]> {
  const changes: string[] = [];
  await mustSucceed(`marking ${container} open`, configSet(ctx, container, MARKER, "open"));
  changes.push(`${MARKER}=open`);
  const present = ENV_KEYS.filter((key) => key in config);
  for (const key of present) await mustSucceed(`unsetting ${key} of ${container}`, configUnset(ctx, container, key));
  if (present.length > 0) changes.push(`proxy environment removed (${present.length} ${present.length === 1 ? "key" : "keys"})`);
  if (hasLocalNic) {
    await mustSucceed(`restoring the eth0 of ${container}`, deviceRemove(ctx, container, "eth0"));
    changes.push("eth0 override removed, the profile's NIC applies again");
  }
  return changes;
}
