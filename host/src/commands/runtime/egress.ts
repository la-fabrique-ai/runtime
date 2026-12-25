// forge egress [<owner/repo>] [strict] and forge egress log [<owner/repo>].
//
// Every container of a project goes out by forge-proxy and nothing else; no setting, option or command
// gives one a direct way out, so there is no `open`. What is left: reading the state of a container, the
// journal (egress-log.ts), and `strict`, which moves a container that still has the old direct rule
// (one created before the change) behind the proxy.
//
// Switching only touches Incus configuration of a STOPPED container (conntrack keeps connections opened
// before an ACL change alive). The calls are ordered so that an interruption leaves the container
// stricter, never looser: the ACL goes on first, then the environment. The files inside the container
// follow when it next starts. A container's state is its eth0, never a label: no marker is written.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { validateRepo } from "../../../../shared/src/safe-text/validate.ts";
import { readAllowlist } from "../../services/egress/allowlist.ts";
import { allowlistPath } from "../../services/config/paths.ts";
import { requireContainerForRepo } from "../../services/incus/containers.ts";
import { configSetMany, deviceOverride, deviceSet, forgeProject, listInstances } from "../../services/incus/incus.ts";
import { effectiveEgress, egressNames } from "../../services/incus/objects.ts";
import { ENV_KEYS, instanceEnv, requireStrictRuntime } from "../../services/egress/strict.ts";
import { resolveRepo } from "./resolve.ts";
import { cmdLog } from "./egress-log.ts";

const USAGE = "Usage: forge egress [<owner/repo>] [strict] | forge egress log [<owner/repo>]\n" +
  "Old lines of the log may name the wrong container: addresses are reused.";

export async function cmdEgress(ctx: Context, a?: string, b?: string): Promise<number> {
  if (a === "log") return cmdLog(ctx, b);
  if (b === "open") {
    throw new ForgeError("there is no open mode: every container goes out by forge-proxy, and nothing gives one a direct way out. " +
      "executors.strict only chooses the proxy's list (the closed one, or every public name on ports 80 and 443).");
  }
  if (b !== undefined && b !== "strict") throw new ForgeError(USAGE);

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
      // Display only: the file is created by `forge setup`, never here.
      const path = allowlistPath();
      const entries = readAllowlist(path);
      ctx.out(entries === null
        ? `allowlist: ${path} (not created yet: run forge setup)`
        : `allowlist: ${path} (${entries.length} ${entries.length === 1 ? "entry" : "entries"})`);
    } else if (current === "open") {
      ctx.err(`WARNING: ${container} still has the old direct rule, from before every container went out by forge-proxy. ` +
        `On the stopped container: forge egress ${repo} strict.`);
    } else {
      ctx.err(`WARNING: the eth0 of ${container} matches neither the proxy rule nor the old direct one (changed by hand?). ` +
        `Inspect it: incus --project ${forgeProject()} config device show ${container}`);
    }
    return 0;
  }

  if (current === "?") {
    throw new ForgeError(
      `${container}: its eth0 device does not match the proxy rule or the old direct one (changed by hand?). ` +
      `Refusing to overwrite it: inspect it with 'incus --project ${forgeProject()} config device show ${container}'.`);
  }
  if (current === "strict") {
    ctx.out(`${repo}: already behind the proxy`);
    return 0;
  }
  if (instance.status !== "Stopped") {
    throw new ForgeError(`${container} is running: stop it first: forge stop ${repo}`);
  }
  const changes = await toStrict(ctx, container, instance.devices.eth0 !== undefined);
  for (const change of changes) ctx.out(`changed: ${change}`);
  ctx.out(`${repo}: now behind the proxy. The settings inside the container follow when it next starts (forge team converge).`);
  return 0;
}

// Order: the NIC filter, then the environment. Returns one line per step applied.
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
  const proxy = instanceEnv(plan);
  const env = Object.fromEntries(Object.entries(proxy).map(([k, v]) => [`environment.${k}`, v]));
  await mustSucceed(`setting the proxy environment of ${container}`, configSetMany(ctx, container, env));
  return [
    `eth0 filtered by ${names.strictAcl}, default egress and ingress reject`,
    `proxy environment set (${ENV_KEYS.length} keys, ${proxy.HTTPS_PROXY})`,
  ];
}
